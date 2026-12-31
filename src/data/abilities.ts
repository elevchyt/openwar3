import { MappedData } from "mdx-m3-viewer/dist/cjs/utils/mappeddata";
import { SKIN_FILES, backfillStrings, loadProfile } from "./reforgedProfiles";
import { layCustomKeys } from "./customKeys";
import type { DataSource } from "../vfs/types";
import { gameNum } from "./gameplayConstants";
import { rowInEdition } from "./edition";
import { isHarvestCode } from "./races";
import { decodeGameText } from "../vfs/gameText";

// Ability data registry (plan §4, spells slice). Merges WC3's AbilityData.slk
// (numbers), per-race AbilityFunc.txt (icon/effect art/buttonpos) and
// AbilityStrings.txt (name/tooltip/hotkey) into one lookup keyed by ability id.
//
// The crucial field for modularity is **`code`** — the base ability an object
// derives from. A custom map's "Super Holy Light" gets a new alias id but keeps
// `code=AHhb`, so the sim dispatches its behaviour off `code`, never the alias.
// That is what lets us translate arbitrary maps without per-map code.

/** The three base codes REPAIR ships as — Repair, Restoration and Renew. One behaviour, three
 *  rows, and the only reason to tell them apart is Renew's missing `nonancient` (see
 *  KNOWN_ABILITIES). Shared so the sim and the command card agree on what a repair ability is. */
export function isRepairCode(code: string): boolean {
  return code === "Arep" || code === "Arst" || code === "Aren";
}

/** The base codes CRITICAL STRIKE ships as. One behaviour, two rows — and the sibling
 *  aliases fold into them for free, because AbilityData.slk gives each clone the base row's
 *  `code`: "Critical Strike (creep)" (ACct) and "Critical Strike (item)" (AIcs) both carry
 *  `code=AOcr`, and Chen's campaign Drunken Brawler (Acdb) carries `code=ANdb`.
 *
 *  Why they are one implementation rather than two: AbilityMetaData.slk hands both rows the
 *  SAME field group — `Ocr1..Ocr6` are declared `useSpecific=AOcr,ACct,ANdb` — so dataA is
 *  "Chance to Critical Strike" (a percent, maxVal=100), dataB the damage multiplier and dataD
 *  "Chance to Evade" (a fraction, maxVal=1) on the Brewmaster exactly as on the Blademaster.
 *  Drunken Brawler is Critical Strike with the evasion half switched on:
 *  AOcr = 15% × 2/3/4, ANdb = 10% × 2/3/4 with a 7/14/21% dodge. */
export function isCriticalStrikeCode(code: string): boolean {
  return code === "AOcr" || code === "ANdb";
}

/** How an ability is aimed. Derived from its `code` (see KNOWN_ABILITIES). */
export type TargetType = "none" | "unit" | "point" | "passive";

/**
 * TARGETS ALLOWED, in one vocabulary.
 *
 * The game writes the same flag two ways and reads both. `UI\UnitEditorData.txt` [targetList] is
 * the list, and it names each word's alternates: `enemies` is also `enem`/`enemy`, `allies` is
 * `alli`/`ally`, `invulnerable` is `invu`, `vulnerable` is `vuln`, `player` is `play`, `notself`
 * is `nots`, `organic` is `orga`, `mechanical` is `mech`, `structure` is `stru`, `ground` is
 * `grou`, `neutral` is `neut`, `nonhero` is `nonh`, `alive` is `aliv`, `debris` is `debr`,
 * `terrain` is `terr`. Blizzard's own SLK rows mostly use the SHORT forms (`[AIsa] targs1 =
 * air,ground,friend,self,vuln,invu,nonsapper`), and a map saved by the World Editor writes the
 * LONG ones (Extreme Candy War's Immolate is `air,enemies,ground,neutral,organic`).
 *
 * Every reader in the engine asks for one spelling, so every list is folded to it where it is
 * LOADED (the SLK here, a map's w3a in objectData.ts) and again where it is judged (targeting.ts,
 * `World.targetAllowed`), which is what makes a hand-built list in a test mean the same thing.
 * Reading `enemies` as nothing was the whole of "Immolate cannot target enemy units": the list
 * then named `neutral` as its only allegiance and every enemy was refused as `Notenemy`.
 */
const TARGET_FLAG_ALIASES: Readonly<Record<string, string>> = {
  enemies: "enemy", enem: "enemy",
  allies: "allies", alli: "allies", ally: "allies",
  invulnerable: "invu", vulnerable: "vuln",
  play: "player", playerunits: "player",
  nots: "notself", orga: "organic", mech: "mechanical", stru: "structure", grou: "ground",
  neut: "neutral", nonh: "nonhero", aliv: "alive", debr: "debris", terr: "terrain",
};

/**
 * A form toggle's `Eme2` "Morphing Flags" (DataB), as `UI\UnitEditorData.txt` [morphFlags] numbers
 * the bits: 0 Uninterruptable, 1 Immediate Landing, 2 Immediate Take Off, 3 Permanent, 4 Requires
 * Payment. Only a row that names its alternate unit in `UnitID1` carries the column — Call to Arms
 * keeps its militia's id in DataB — so anything else reads 0.
 */
export const MORPH_FLAG_IMMEDIATE_LANDING = 2;
export const MORPH_FLAG_PERMANENT = 8;
export const MORPH_FLAG_REQUIRES_PAYMENT = 16;
export function morphFlags(lvl: { summon: string; data: number[] } | undefined): number {
  const v = lvl?.summon ? lvl.data[1] : 0;
  return v === undefined || Number.isNaN(v) ? 0 : v;
}

/**
 * The same list as a SET, normalised once and kept.
 *
 * Every legality question a spell asks — may this ability touch that body — is a handful of
 * membership tests against an ability row's Targets Allowed, and the row is a CONSTANT: the SLK
 * boundary normalises it as the def is built (`targetFlags` above), and a map's edit REPLACES the
 * array rather than editing it (data/objectData.ts). Yet the hot path was rebuilding it per call —
 * `new Set(normalizeTargetFlags(flags))`, which trims, lower-cases, alias-maps and de-duplicates
 * with `includes` into a fresh array, then allocates a Set — and `targetAllowed` did it TWICE,
 * once for itself and once inside `targsKindError`. Profiled in a 287-unit fight at 6× CPU
 * throttle, that path was ~24% of the whole frame, because an autocast scan asks it for every
 * unit against every candidate several times a second.
 *
 * So it is asked once per ARRAY and remembered against that array's identity. A WeakMap is what
 * makes that safe without a lifetime: the entry dies with the def. It is EXACT — the same words
 * in the same order produce the same set — which matters more here than the speed, because this
 * sits under the sim and the sim must stay deterministic.
 *
 * `TargetFlagCache.enabled` turns it off so the claim can be measured in a real match rather than
 * argued, as `SightStamps.enabled` and `TerrainCull.enabled` do for theirs.
 */
export const TargetFlagCache = { enabled: true };
const EMPTY_FLAGS: ReadonlySet<string> = new Set<string>();
const FLAG_SETS = new WeakMap<readonly string[], ReadonlySet<string>>();
/** Rows handed in as raw text rather than as a def's array — a small, closed vocabulary. */
const FLAG_SETS_BY_TEXT = new Map<string, ReadonlySet<string>>();

export function targetFlagSet(list: string | readonly string[] | undefined | null): ReadonlySet<string> {
  if (list === undefined || list === null) return EMPTY_FLAGS;
  if (typeof list === "string") {
    if (!TargetFlagCache.enabled) return new Set(normalizeTargetFlags(list));
    let hit = FLAG_SETS_BY_TEXT.get(list);
    if (hit === undefined) {
      hit = new Set(normalizeTargetFlags(list));
      FLAG_SETS_BY_TEXT.set(list, hit);
    }
    return hit;
  }
  if (list.length === 0) return EMPTY_FLAGS;
  if (!TargetFlagCache.enabled) return new Set(normalizeTargetFlags(list));
  let hit = FLAG_SETS.get(list);
  if (hit === undefined) {
    hit = new Set(normalizeTargetFlags(list));
    FLAG_SETS.set(list, hit);
  }
  return hit;
}

export function normalizeTargetFlags(list: string | readonly string[]): string[] {
  const words = typeof list === "string" ? list.split(",") : list;
  const out: string[] = [];
  for (const raw of words) {
    const w = raw.trim().toLowerCase();
    if (!w || w === "_" || w === "-") continue;
    const canon = TARGET_FLAG_ALIASES[w] ?? w;
    if (!out.includes(canon)) out.push(canon);
  }
  return out;
}

/** One persistent model a buff hangs on the unit it is applied to, with the
 *  attachment point it rides. A buff row can list SEVERAL — Bloodlust puts a
 *  model on each hand, Spiked Carapace four on the chest (see parseBuffFx). */
export interface BuffFx {
  path: string; // .mdx model path
  /** The `Targetattach` tokens for this model ("origin", "overhead",
   *  ["chest","mount","left"], …). Matched — unordered — against the target
   *  model's attachment node names ("Chest Mount Left Ref"). [] = no attachment
   *  named, so the effect just sits at the unit's origin. */
  attach: string[];
  /**
   * Which SIZE of the model's clips to play — the qualifier its animation names carry.
   *
   * A handful of target-art models ship one set of clips per target size instead of one set
   * full stop: `ensnareTarget.mdx` is Birth/Stand/Death, "Birth Medium"/"Stand Medium"/
   * "Death Medium" and "Birth Large"/"Stand Large"/"Death Large" (`ensnare_AirTarget.mdx` the
   * same, down to a lower-case "Death medium"), because a net thrown over a Peasant and one
   * thrown over a Kodo Beast are the same model at three sizes. The plain, unqualified clips
   * are the SMALL set, so "" is a real value and the default.
   *
   * Filled in by whoever applies the buff, because only they know what it landed ON (sim
   * world.ts `bodySize`); the renderer just plays the clip that matches, falling back to the
   * plain one on any model that ships only the one set — which is all but a few of them.
   */
  anim?: string;
  /**
   * The node ON THIS MODEL that the holder is hung from — set only on a buff's CARRIER (see
   * `BuffDef.carrier`), where the relationship runs the other way round from every other buff
   * model: the effect stands on the ground at the holder's feet, and the holder's BODY rides
   * one of the effect's own nodes (`["sprite","first"]` → "Sprite First Ref"). Absent on
   * everything else, which is worn on the holder like ordinary buff art.
   */
  carry?: string[];
  /** `Effectsoundlooped` — the AbilitySounds LABEL of the bed that plays for as long as the model
   *  stands: a carrier's (`[Bcyc] Effectsoundlooped = CycloneLoop`), or a building's Liquid Fire
   *  (`[Bliq]`, LiquidFireLoop). A label, not a path. */
  loop?: string;
  /** PLANTED rather than worn: the model rides its attachment point but keeps the facing it
   *  landed with instead of turning with its holder. Set by the renderer for the art of a buff
   *  that PINS its holder (`root`: Ensnare, Web, Entangling Roots) — a net thrown over a Grunt
   *  lies on him, and when he turns to swing at somebody the net does not turn with him. */
  planted?: boolean;
}

/** A buff — its own object type in the data, with its own `[B….]` section in the same
 *  AbilityFunc/AbilityStrings files the abilities live in. What the info panel's
 *  **Status** row shows comes from HERE, not from the ability that applied it:
 *
 *      [Bblo]  Buffart     = ReplaceableTextures\CommandButtons\BTNBloodLust.blp
 *              Bufftip     = Bloodlust
 *              Buffubertip = "This unit has Bloodlust; its attack rate and movement
 *                             speed are increased."
 *
 *  `Buffart` is an ICON (a CommandButtons BLP), unlike every other art field on the row,
 *  which names a model. And the name is often NOT the ability's: Slow (`Aslo`) hangs
 *  `Bfro`, whose Bufftip is "Slowed" — the state the unit is in, which is what a status
 *  row is for. */
export interface BuffDef {
  id: string; // the `B….` code
  icon: string; // Buffart — the status-row icon
  name: string; // Bufftip — the tooltip title
  tip: string; // Buffubertip — the tooltip body (WC3 markup intact)
  fx: BuffFx[]; // Targetart(s) — the models it hangs on its holder (see buffFxOf)
  /**
   * The model the holder RIDES, when this buff is one that throws its holder into the air
   * — null for every other buff (see buffCarrierOf). Four rows in the game are shaped like
   * this, and every one of them is a toss: Cyclone (`Bcyc`, `Bcy2`), Tornado's spin (`Btsp`)
   * and Impale (`BUim`).
   */
  carrier: BuffFx | null;
  /** `Effectsoundlooped` — the AbilitySounds LABEL of the bed the buff's effect holds while it
   *  lasts ("" for most). Read for exactly one kind of buff so far: a summon's TIMED LIFE, which
   *  is what `[BNto] Effectsoundlooped = TornadoLoop` is (its EditorSuffix is "(Timed Life)") —
   *  the Tornado's howl (mapViewer `summonLoops`). */
  loop: string;
  /** `EditorSuffix` — what the World Editor prints after the name to tell two rows with the
   *  SAME name apart. Nearly always cosmetic, and load-bearing for exactly one family: the
   *  buffs that come in an AIR twin and a GROUND twin. Ensnare's `buffid1` is `Bena,Beng` and
   *  Web's is `Bwea,Bweb` — one row each per domain, wearing `ensnareTarget.mdx` and
   *  `ensnare_AirTarget.mdx` — and this suffix (" (Air)" / " (Ground)") is the only thing in
   *  the data that says which is which. See `AbilityRegistry.domainBuff`. */
  suffix: string;
  /** `LightningEffect` — a ribbon the buff's EFFECT strings (a LightningData row id, "" for
   *  nearly all). Mana Flare's is the one that matters: `[Bmfl] LightningEffect = MFPB` is the
   *  bolt from the Faerie Dragon to the enemy whose cast it punishes. */
  lightning: string;
  /** `Specialart` — a PROC of the buff's. Read for Mana Flare's: `[Bmfa] Specialart =
   *  …\ManaFlare\ManaFlareBoltImpact.mdl`, the thunder where the flare's bolt lands. */
  specialArt: string;
  /** `Missileart` / `Missilespeed` / `Missilearc` — what a buff THROWS: `[BNlm]`'s is a Lava
   *  Spawn's other half on its way out (SimWorld.tickSplit). "" / 0 for nearly all. */
  missileArt: string;
  missileSpeed: number;
  missileArc: number;
}

/** An `EfctID` cell as ONE effect object's code; the table's blanks are `-` and `_`. */
export function effectIdOf(cell: string): string {
  const id = cell.split(",")[0].trim();
  return id.length === 4 ? id : "";
}

/** The two rows one buff is read from: its `[B….]` section in the AbilityFunc files (art,
 *  icon, sounds) and in the AbilityStrings files (name, tooltip, editor suffix). A map's
 *  `war3map.w3h` is laid over these as rows of the same shape (objectData.ts). */
export interface BuffSource {
  f?: { string(key: string): string | undefined };
  s?: { string(key: string): string | undefined };
  /** The tooltip was written UNQUOTED in the install's file (see buffUbertip). */
  bareTip: boolean;
}

/** Read one buff off its rows — the one reader the install's buffs and a map's share. */
export function buffDefOf(id: string, { f, s, bareTip }: BuffSource): BuffDef {
  return {
    id,
    icon: f ? str(f, "Buffart") : "",
    name: rawTip(s ? str(s, "Bufftip") : "") || id,
    tip: s ? buffUbertip(str(s, "Buffubertip"), bareTip) : "",
    fx: buffFxOfRow(f),
    carrier: buffCarrierOf(f),
    loop: f ? str(f, "Effectsoundlooped") : "",
    suffix: s ? str(s, "EditorSuffix") : "",
    lightning: f ? str(f, "LightningEffect").split(",")[0].trim().toUpperCase() : "",
    specialArt: f ? mdlPath(str(f, "Specialart").split(",")[0]) : "",
    missileArt: f ? mdlPath(str(f, "Missileart").split(",")[0]) : "",
    missileSpeed: f ? Number(str(f, "Missilespeed")) || 0 : 0,
    missileArc: f ? parseFloat(str(f, "Missilearc").split(",")[0]) || 0 : 0,
  };
}

/** The buff-derived fields of an ability (`AbilityDef.buffFx`/`buffArt`/`buffEffectArt`/
 *  `buffSpecialArt`/`buffSpecialAttach`), re-read off whatever rows its FIRST buff now has —
 *  for a map whose `war3map.w3h` re-dressed a buff an ability already points at. */
export function reReadAbilityBuffArt(def: AbilityDef, source: BuffSource): void {
  const fx = buffFxOfRow(source.f);
  def.buffFx = fx;
  def.buffArt = fx[0]?.path ?? "";
  const field = (k: string): string => (source.f ? str(source.f, k) : "");
  def.buffEffectArt = mdlPath(field("Effectart"));
  def.buffSpecialArt = mdlPath(field("Specialart"));
  def.buffSpecialAttach = field("Specialattach").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
}

/** The EFFECT OBJECT's fields of an ability (`AbilityDef.fxArt` … `fxSound`), re-read off
 *  whatever rows the `[X….]` its `EfctID1` names now has — `reReadAbilityBuffArt`'s twin, for a
 *  map that re-dressed an effect object in the same `war3map.w3h` its buffs are in. */
export function reReadAbilityEffectArt(def: AbilityDef, source: BuffSource): void {
  const field = (k: string): string => (source.f ? str(source.f, k) : "");
  def.fxArt = mdlPath(field("Effectart"));
  def.fxSpecialArt = mdlPath(field("Specialart"));
  def.fxMissileArt = mdlPath(field("Missileart"));
  def.fxMissileSpeed = Number(field("Missilespeed")) || 0;
  def.fxMissileArc = Number(field("Missilearc")) || 0;
  def.fxTargetArt = mdlPath(field("Targetart"));
  def.fxLoopSound = field("Effectsoundlooped"); // a LABEL, not a path
  def.fxSound = field("Effectsound");
}

/** Per-level numbers pulled from AbilityData's level-indexed columns. */
export interface AbilityLevel {
  cost: number; // mana cost (cost1..)
  cooldown: number; // cool1..
  duration: number; // dur1.. — effect duration on normal units
  heroDuration: number; // herodur1.. — (shorter) duration on heroes
  castRange: number; // rng1.. — how close the caster must be (0 = self/no-target)
  area: number; // area1.. — AoE radius
  castTime: number; // cast1.. — cast point / channel flag
  /** dataa1..datai1 as [a,b,c,d,e,f,g,h,i] — meaning is per-ability (see spells). */
  data: number[];
  /** The same nine columns UNPARSED. Most are numbers and `data` is what you want, but a
   *  few carry a rawcode: every morph ability keeps its "Normal Form Unit" in DataA
   *  (`[Abur] DataA1 = ucry`), which `data` can only render as NaN. Read this when the
   *  column names a unit/ability rather than measuring something. */
  dataStr: string[];
  buffs: string[]; // buffid1.. — buff/effect codes this rank applies
  summon: string; // unitid1.. — unit summoned (Water Elemental etc.)
}

/** A blank rank — every field present, nothing set. Lives beside the interface so the one
 *  place that knows the shape is the only place that has to spell it out: the custom-object
 *  overlay pads its level array with these, and the headless tests build their stub abilities
 *  from one. Hand-rolled level literals drift (a `.cjs` test stub with no `dataStr` is what
 *  sent cloneLevel's `[...l.dataStr]` through an undefined and crashed the whole JASS suite);
 *  spreading this can't. Nine slots because DataA..DataI is nine. */
export const emptyAbilityLevel = (): AbilityLevel => ({
  cost: 0, cooldown: 0, duration: 0, heroDuration: 0, castRange: 0, area: 0, castTime: 0,
  data: new Array(9).fill(NaN), dataStr: new Array(9).fill(""), buffs: [], summon: "",
});

/** One script write of an ability field, as `writeAbilityField` takes it: the field's
 *  `AbilityMetaData.slk` id, the 1-based level, the value. */
export type AbilityWrite = [metaId: string, level: number, value: string | number];

export interface AbilityDef {
  /** Set on an INSTANCE's own row only (SimWorld.ownAbilityDef — a unit's or an item's ability a
   *  script wrote a field of): every write, the last per field and level. It is the whole of
   *  what the row differs from its type by, so a LAN client — which runs none of the script — is
   *  handed the row as this list and rebuilds it (SimWorld.abilityRowFromWrites). */
  scriptWrites?: AbilityWrite[];
  id: string; // alias (row id, e.g. "AHhb" or a custom "A000")
  code: string; // base ability code — the dispatch key
  /** The stock ROW a map's own ability was made from (its w3a `oldId`): Test of Balance's `A0OJ`
   *  was made from `AIm2`, whose code is `AIma`. Not the code: `AbilityMetaData.slk` names the
   *  abilities a field belongs to by row, and `Impg` lists `AIm1,AIm2,AImr` and no `AIma`
   *  (objectData.ts `fieldBelongsTo`). Absent on a stock row. */
  baseId?: string;
  isHero: boolean; // learnable hero ability (hero=1)
  isItem: boolean;
  levels: number; // max learnable ranks
  reqLevel: number; // hero level required for rank 1 (ultimates: 6)
  levelSkip: number; // hero levels between ranks (basics: 2 → learn at 1,3,5)
  /** `priority` — how much a Spell Breaker wants this spell's buff: Bloodlust and Frenzy 11, Inner
   *  Fire 10, Slow 3, Faerie Fire 2, Curse 1, and 0 on every other row (spells.ts
   *  `spellStealPlan`). Absent on a hand-built row, which is 0. */
  stealPriority?: number;
  /** `checkDep`, the World Editor's "Check Dependencies": whether this row's `Requires` is asked at
   *  all. 0 on the creep copies that kept the racial research's name (`[ACen] Requires=Roen`), 1 on
   *  the racial rows themselves (`[Aens]`). Absent on a hand-built row, which asks. */
  checkDep?: boolean;
  target: TargetType; // how it's cast (from KNOWN_ABILITIES; "passive" if unknown)
  /** The button draws on no card although the ability is there and can be cast — Channel's
   *  "Visible" option cleared (`shapeChannel`). Distinct from a script's hide, which also stops
   *  the ability being USED; an invisible Channel is how a map gives a unit a spell only its
   *  own triggers or AI ever order. */
  buttonHidden?: boolean;
  /** A SPELLBOOK's contents (`Aspb`, `spb1` = DataA "Spell List"): the abilities the book holds,
   *  owned by the unit while it has the book and shown only on the book's own page. */
  bookSpells?: string[];
  targetFlags: string[]; // targs1 — air/ground/enemy/friend/organic/notself/…
  autocast: boolean; // can toggle autocast (Heal, Slow, …)
  name: string;
  icon: string; // command-button BLP path (art) — level 1's, when the row names one per level
  /** `Art` as a LIST: a few rows name one icon per level ("…\\PASBTNHumanLumberUpgrade1.blp,
   *  …\\PASBTNHumanLumberUpgrade2.blp"), which read as one path names a file that does not exist.
   *  `icon` is the first; the command card shows the one for the unit's level (iconAt). */
  icons?: string[];
  /** `Researchart` — the hero skill page's icon. A passive's `Art` is its PASBTN (the frameless
   *  face the command card shows), and its learn button is the framed BTN named here instead
   *  ([AHbh] Art=PASBTNBash, Researchart=BTNBash). Empty: the page falls back on `icon`. */
  researchIcon?: string;
  hotkey: string; // Hotkey — the letter that CASTS it from the command card
  /** Researchhotkey — the letter that LEARNS it on the hero's skill page. A separate
   *  string in AbilityStrings, and for a passive it is the ONLY one: Bash ([AHbh]),
   *  Critical Strike, Devotion Aura, Evasion and every other passive/aura carry
   *  `Researchhotkey` with no `Hotkey` at all (nothing casts them), so keying the learn
   *  page off `hotkey` left exactly those buttons mouse-only. Falls back to `hotkey`. */
  researchHotkey: string;
  buttonX: number; // command-card column when active (buttonpos)
  buttonY: number; // command-card row when active
  learnX: number; // learn-skill page column (researchbuttonpos — usually row 0)
  learnY: number; // learn-skill page row
  research: boolean; // shown in the learn-skill page (hero ability)
  // Tooltip strings, WC3 markup intact (`|cffffcc00`/`|r`/`|n` — rendered by
  // src/ui/wc3Text.ts). `Tip` is the tooltip TITLE the game itself writes, gilded
  // hotkey letter and rank suffix included: "Holy Ligh|cffffcc00t|r - [|cffffcc00Level 1|r]".
  tips: string[]; // per-level titles (Tip)
  uberTips: string[]; // per-level bodies (Ubertip)
  researchTip: string; // learn-skill page title (Researchtip); "%d" = the rank being learned
  researchUberTip: string; // learn-skill page body (Researchubertip) — lists every rank
  /** The REVERSE direction's button, for the abilities that are one row wearing two faces:
   *  `Unart`/`Unbuttonpos`/`Unhotkey`/`Untip`/`Unubertip` beside the plain ones. Every
   *  Order/Unorder pair carries them (`[Aroo]` Order=root Art=BTNRoot Tip="Root" against
   *  Unorder=unroot Unart=BTNUproot Untip="Uproot"), as does every autocast toggle
   *  (Renew's WispHealOn/Off). The plain half is what the ability can DO next, so a rooted
   *  Ancient — whose next move is to pull itself up — wears the `un` half.
   *
   *  Empty strings / -1 when the row names none, which is the overwhelming majority. */
  unIcon: string;
  /** The `Unorder` half itself — the order that switches the ability OFF ("unburrow",
   *  "unrobogoblin", "militiaoff"). Its PRESENCE is the fact worth reading: an ability with
   *  one can be switched off by pressing it again, and one without cannot. That is the line
   *  between a form TOGGLE and a TIMED form — `[Abur]`, `[ANrg]`, `[Aetf]`, `[Astn]`,
   *  `[Arav]`, `[Asb1]` and `[Amil]` all carry an Unorder, while the two hero forms `[ANcr]`
   *  (Chemical Rage) and `[AEme]` (Metamorphosis) carry none at all and run themselves out
   *  instead. See SimWorld.morphToggle. */
  unOrder: string;
  unHotkey: string;
  unTip: string;
  unUberTip: string;
  unButtonX: number;
  unButtonY: number;
  levelData: AbilityLevel[]; // index 0 = rank 1
  // Effect model paths (from AbilityFunc) — the renderer plays these on cast.
  missileArt: string; // travelling projectile (Storm Bolt hammer, Death Coil orb)
  /** `Missilespeed` — how fast that projectile flies, in world units a second. Real data
   *  (Shock Wave 1050, Carrion Swarm 1100, Breath of Fire 1050), and it MATTERS for the
   *  wave spells: their missile is the spell, so its speed is how long the line takes to
   *  sweep and therefore when each unit along it is struck. 0 when the row names none. */
  missileSpeed: number;
  /**
   * `Missilearc` — how high that projectile is thrown, as a FRACTION of the distance (the peak
   * above the straight line is `arc × distance`; see sim/missile.ts, which flies attack and
   * spell missiles alike). Real data again: Acid Bomb and Healing Spray 0.4, Hurl Boulder 0.3,
   * Cluster Rockets 0.2, Drunken Haze 0.15, the Blood Mage's spheres 0.05; Storm Bolt and Death
   * Coil state none and fly straight. The file writes it as a per-level-looking list on a few
   * rows ("0.0,0.15"); the first entry is the missile's. 0 when the row names none.
   */
  missileArc: number;
  /**
   * EVERY model in `Targetart`, in the file's own order — `targetArt` is this list's first
   * entry and nothing else changed.
   *
   * The field is a comma-separated LIST for a handful of abilities, and for two of them the
   * order is a lookup rather than a set to play together. `[Arev]` "Revive Hero" is the clear
   * case, and it is why this exists:
   *
   *     Targetart=…\Human\ReviveHuman\ReviveHuman.mdl,…\Orc\ReviveOrc\ReviveOrc.mdl,
   *               …\Undead\ReviveUndead\ReviveUndead.mdl,…\NightElf\ReviveNightElf\…,
   *               …\Demon\ReviveDemon\ReviveDemon.mdl
   *
   * — five models indexed BY RACE, in `RACE_INDEX`'s own order with Demon on the end. A hero
   * standing back up at its altar wears the one for its race, so reading only the first (which
   * is what `mdlPath` does, and rightly, for every other field) would raise every race's hero
   * in a human light. See `SimWorld.reviveFallenHero`.
   */
  targetArts: string[];
  targetArt: string; // effect attached to the target (Holy Light burst, Heal); for an
  //                    aura this is the BIG model shown under its OWNER only.
  /** `Targetattach` — the attachment point `targetArt` rides, in the same token form as a
   *  buff's (see BuffFx.attach). Almost every ability leaves it empty, because its target
   *  art is a one-shot burst at the victim's feet. The ORBS are what it exists for here:
   *  `[AIfb] Targetattach = weapon` hangs the fire orb on the carrier's weapon hand, and
   *  those models are loops rather than bursts (src/sim/orbs.ts, World.orbAttachments). */
  targetAttach: string[];
  /** One `Targetattach` spec PER `targetArts` model — `Targetattach` for model 0 and
   *  `Targetattach<i>` for model i, exactly as a buff row pairs them (see buffFxOf) — or per
   *  `Targetattachcount` where that is more (`[Asph]`: one model, three points). Only the
   *  rows whose target art is several models WORN at once need it: `[Atol]`, the Tree of
   *  Life's upgrade, hangs one model on the tree's origin and one in each hand
   *  (`Targetattach1 = hand,left`, `Targetattach2 = hand,right`). */
  targetAttaches?: string[][];
  casterArt: string; // effect attached to the caster (Thunder Clap ring)
  /** `Casterattach` — where `casterArt` rides, in the same token form as `targetAttach`.
   *  Most rows name nothing (a Thunder Clap ring erupts at the caster's feet), so this is
   *  for the few whose caster art is WORN: `[ACsp] Casterattach = overhead` is the Zzz that
   *  floats over a creep asleep at night (Units\NeutralAbilityFunc.txt, "creeps sleeping"). */
  casterAttach: string[];
  specialArt: string; // extra one-shot effect (Flame Strike's erupting fire pillar)
  /** `Specialattach` — where `specialArt` rides, in the same token form as `targetAttach`.
   *  Eat Tree hangs its sprite on the Ancient's own `eattree` bone; most rows name nothing
   *  and the model simply sits at the unit's origin. */
  specialAttach: string[];
  effectArt: string; // ability "beware"/effect art — Flame Strike's ground warning ring
  areaArt: string; // AoE ground effect (Blizzard, Rain of Fire)
  /** AbilityFunc `Effectsound` — a LABEL into `UI\SoundInfo\AbilitySounds.slk`, not a path
   *  (`PowerupSound` → Tomes.wav, `ReceiveGold` → ReceiveGold.wav). Most abilities carry
   *  none and sound themselves off their effect model's embedded SND event instead, which
   *  is why this is a fallback rather than the primary source: of the powerups, the runes
   *  and glyphs name `Effectsound=PowerupSound` while every TOME names nothing at all and
   *  relies on the SND…AITM event inside its Target model (verified in
   *  Units\ItemAbilityFunc.txt + AbilitySounds.slk row Y49). */
  effectSound: string;
  /** AbilityFunc `Effectsoundlooped` — the LABEL of the bed that plays for as long as the
   *  ability's effect runs (`[ANst] Effectsoundlooped = StampedeLoop`, `[AUls]` →
   *  LocustSwarmLoop). The channelled FIELDS mostly carry theirs on their effect object
   *  instead (see fxLoopSound); these two carry it on the ability itself. */
  effectSoundLooped: string;
  buffArt: string; // buffFx[0]'s path — the primary persistent model (convenience).
  /** The buff's own `Effectart` — the effect played when the buff ENDS, as distinct from
   *  buffFx (worn while it lasts) and the ability's `Effectart` (a pre-cast warning).
   *  This is where an unsummon lives: `[BOsf] Effectart = …\feralspiritdone.mdl` is what
   *  replaces a Feral Spirit wolf when its timer runs out. Verified 2026-07 against the
   *  real game data (BOsf/BNsg/BNsq/BNsw all carry it). */
  buffEffectArt: string;
  /** The buff's own `Specialart` — a PROC, and what it means is per-ability, so read it
   *  only where you know the ability: Frost Armor's is the chill on an attacker, Mirror
   *  Image's (`[BOmi]` MirrorImageDeathCaster) is an illusion popping, and Blizzard's own
   *  comment on `[BNlm]` says the Lava Spawn's "is used when the lava monster splits".
   *  Never treat it as a generic death/unsummon slot. */
  buffSpecialArt: string;
  /** …and where on the target it hangs: the buff row's `Specialattach` tokens (`[BEim]
   *  Specialattach = head` puts Immolation's flare on the burnt unit's head), the same shape
   *  as `targetAttach`. Empty = the model's origin. */
  buffSpecialAttach: string[];
  /** The PERSISTENT models worn by a unit carrying this ability's buff (buffid1),
   *  each with its attachment point: Divine Shield's bubble, Banish's ethereal glow,
   *  the small per-unit aura swirl (GeneralAuraTarget), Bloodlust's two hand flames.
   *  This — NOT the ability's own TargetArt — is where a buff's art lives; most
   *  buff-applying abilities have no TargetArt at all. */
  buffFx: BuffFx[];
  /** The `EfctID1` column's own `[X….]` section in AbilityFunc — the EFFECT OBJECT, a
   *  third art carrier alongside the ability and its buff, and the one an area FIELD's
   *  art actually lives on. Six of the fields are Blizzard's own: `[AHbz] EfctID1 = XHbz`,
   *  and `[XHbz]` is where `BlizzardTarget.mdl` and `Effectsoundlooped=BlizzardLoop` sit.
   *  The ability row itself names no art at all for any of them, which is why Tranquility,
   *  Earthquake and Death and Decay used to land in silence with nothing on the ground.
   *
   *    [XEtq]  Effectart = …\Tranquility\Tranquility.mdl   Effectsoundlooped = TranquilityLoop
   *    [XOeq]  Effectart = …\EarthQuake\EarthQuakeTarget.mdl  Effectsoundlooped = EarthquakeLoop
   *    [XUdd]  Effectart = …\DeathandDecay\DeathandDecayTarget.mdl
   *    [XNhs]  Specialart = …\Human\Heal\HealTarget.mdl     (Healing Spray's per-target burst)
   *
   *  `fxLoopSound`/`fxSound` are AbilitySounds.slk LABELS, like `effectSound` — not paths. */
  effectId: string; // the `EfctID1` code itself (`XEsn`), "" for none
  fxArt: string; // the effect object's Effectart — the field/area model
  fxSpecialArt: string; // its Specialart — the per-target burst (Healing Spray)
  fxMissileArt: string; // its Missileart (the rock a Volcano throws), with the two numbers it flies at
  fxMissileSpeed: number;
  fxMissileArc: number;
  /** …and its Targetart: the model an effect object PUTS somewhere rather than paints — Sentinel's
   *  `[XEsn] Targetart = Units\NightElf\Owl\Owl.mdl`, the owl on its tree. */
  fxTargetArt: string;
  fxLoopSound: string; // Effectsoundlooped — the bed under a running field
  fxSound: string; // Effectsound — the one-shot per wave (BlizzardWave)
  /** AbilityFunc `LightningEffect` — the LightningData row ids this ability strings between
   *  its caster and its targets (`CLPB,CLSB` for Chain Lightning, `DRAB,DRAL,DRAM` for the
   *  Drains). These are NOT models: a lightning is a ribbon linking two moving points, drawn
   *  by src/render/lightningOverlay.ts off `Splats\LightningData.slk` (src/data/lightning.ts).
   *  Order matters — the primary bolt (caster → first target) comes first, the secondary
   *  (target → target) second; the Drain's three are life+mana, life, mana in that order. */
  lightning: string[];
  animNames: string[]; // caster animation tags (AbilityFunc "animnames": spell,throw,slam…)
  // The ability's ORDER STRING (AbilityFunc `Order=holybolt`, and `Orderon`/`Orderoff`
  // for an autocast toggle). This is the name a script casts it by: the GUI's "Unit -
  // Order <unit> to <ability>" compiles to IssueTargetOrder(u, "holybolt", target), so
  // without it a trigger can't make a unit cast anything (7.17).
  order: string;
  orderOn: string; // autocast on (Orderon)
  orderOff: string; // autocast off (Orderoff)
}

/** The directional WAVES — the first shape in NO_AOE_CURSOR's list, and the three wave groups of
 *  AbilityMetaData it is read off. A set of its own because the computers aim a wave as a corridor
 *  from the caster (ai/casting.ts, ai/plus/casting.ts), which is not what "no circle" means. */
export const DIRECTIONAL_WAVES: ReadonlySet<string> = new Set<string>([
  "AOsh", "ACsh", "ACst", // Shockwave, and the creep/trap variants
  "AUcs", "ACca", // Carrion Swarm (+ creep)
  "ANbf", "ACbc", "ACbf", "ACcv", // Breath of Fire/Frost, Crushing Wave
  "AUim", "ACmp", // Impale (+ creep)
]);

/**
 * Point-target spells that arm with NO `SpellAreaOfEffect` circle under the cursor.
 *
 * The circle answers one question — *which units will this catch if I click here* — so
 * WC3 draws it for a spell whose `Area` is a radius of EFFECT ON UNITS centred on the
 * clicked point (Blizzard, Flame Strike, Rain of Fire) and for nothing else. Two shapes
 * carry an `Area` that is not that, and get a bare cursor in the real client:
 *
 *  1. **A directional wave.** The line/cone leaves the CASTER and travels toward the
 *     click, so `Area` is its WIDTH where it starts, not a radius at the cursor — the
 *     click only picks a direction. The family is readable straight off
 *     `Units\AbilityMetaData.slk`: abilities sharing a hardcoded implementation share a
 *     `useSpecific` group for their Data fields, and the three wave groups are exactly
 *     `Osh1..4` (AOsh,ACsh,ACst), `Ucs1..4` (AUcs,ANbf,ACbc,ACbf,ACca,ACcv) and `Uim1..4`
 *     (AUim,ACmp). `AbilityData.slk` agrees: Carrion Swarm reads `Area1`=100 as its START
 *     width and `DataD1`=300 as its end width, `DataC1`=800 out from the caster.
 *  2. **An area that touches no units at all.** Far Sight's `Area1`=900 is a REVEAL
 *     radius — "Reveals the area of the map that it is cast upon for <Dur1> seconds"
 *     (`OrcAbilityStrings [AOfs]`), and its `targs1` is `_` because there is nothing to
 *     target. Nothing gets caught, so there is nothing to preview.
 *  3. **An area measured around the CASTER.** The Scroll of Town Portal's `Area1`=1100 is
 *     the radius of the troops that come ALONG — "Teleports the Hero and any of its nearby
 *     troops to a target friendly town hall" (`ItemStrings [stwp]`) — while the click picks
 *     a destination on the far side of the map (`Rng1`=99999). Drawing an 1100 circle where
 *     the player is pointing would name units the scroll never looks at. Mass Teleport is
 *     the same shape and escapes only because it is aimed at a UNIT (see `AHmt`).
 *     STAMPEDE is this one too: its herd runs from `Area1` = 1000 BEHIND the Beastmaster to
 *     1000 ahead of him, over as much to either side, and `Rng1` = 300 only says how near he
 *     stands to a click that gives the herd its heading. 1.30.4 arms it with the bare reticle.
 *     It is in the list and NOT in DIRECTIONAL_WAVES: nothing leaves him in a line.
 *
 * `targs1` cannot stand in for any of this, and Blizzard (`AHbz`) is the proof: the spell the
 * circle exists for carries `targs1` = `_` exactly as Far Sight does, because its victims come
 * out of the hardcoded implementation rather than out of the flags. So the family is a LIST.
 *
 * Not in here, and worth saying why: Forked Lightning shares Carrion Swarm's `Ucs3`/`Ucs4`
 * cone fields but is cast on a UNIT, so it never arms a point in the first place.
 */
export const NO_AOE_CURSOR: ReadonlySet<string> = new Set<string>([
  // 1 — directional waves
  ...DIRECTIONAL_WAVES,
  // 2 — an Area that is not an effect on units: the REVEALS (see REVEAL_CODES)
  "AOfs", // Far Sight — `Area1` is the radius of map it reveals
  "AIta", // Crystal Ball, and the Arcane Tower's Reveal (`AHta`, code AIta) — the same radius
  "Andt", // Reveal — the Goblin Laboratory's, the same again
  "AIfa", // Flare Gun — "Reveals a target area on the map"
  "Afla", // Flare — the Mortar Team's, the same flare
  // 3 — an Area measured around the caster, not at the click
  "AItp", // Scroll of Town Portal — `Area1` is the escort that travels with the Hero
  "ANst", // Stampede — `Area1` is the ground the herd crosses, and the click is its heading
]);

/**
 * The REVEALS — point abilities whose whole effect is to look at a PLACE: Far Sight, the
 * Crystal Ball (and the Arcane Tower's Reveal, which is its code), the Goblin Laboratory's
 * Reveal, and the two flares (the Mortar Team's `Afla`, the Flare Gun's `AIfa`). They share
 * two things no other point spell has, both for the reason the second clause of NO_AOE_CURSOR
 * gives — nothing on the ground is caught:
 *
 *  · a bare reticle, no `SpellAreaOfEffect` splat (every one is in NO_AOE_CURSOR);
 *  · they may be aimed ON THE MINIMAP (RtsController.minimapClick), because the place they are
 *    looking at is by definition one the player cannot see — which is the minimap's whole job,
 *    and why every one of them carries `Rng1` 99999 (`Andt` `-`: anywhere).
 */
export const REVEAL_CODES: ReadonlySet<string> = new Set(["AOfs", "AIta", "Andt", "AIfa", "Afla"]);

/** Point abilities whose Targets Allowed is not about whoever stands under the pointer: the reveals,
 *  a Stasis Trap (the row is what sets the TRAP off later) and a Town Portal (the hall it lands at).
 *  Their reticle is never tinted by an enemy (RtsController.reticleAim). */
export const AIMS_AT_A_PLACE: ReadonlySet<string> = new Set([...REVEAL_CODES, "Asta", "AItp"]);

/**
 * The CODES whose effect fells every tree it covers though its `targs1` lists no `tree` — the
 * flag list has no way to say it, so the code does. Asked by the sim (what comes down) and by
 * the aiming cursor (which trees light up green, RtsController.aoeTreePoints), so the two can
 * never disagree about a forest.
 *
 *  · `AUdd` Death and Decay — clears a forest in the real game; `targs1` air,ground,structure,ward.
 *  · `AUin` Inferno, and `ANin` its creep twin — "The landing deals 50 impact damage and
 *    flattens/destroys trees in a 250 area of effect" (issue #189); `targs1`
 *    ground,structure,debris,enemy,neutral. The Inferno Stone (`AIin`) is `code = AUin`, so it
 *    comes with it.
 */
export const FELLS_TREES_UNLISTED: ReadonlySet<string> = new Set(["AUdd", "AUin", "ANin"]);

/**
 * The radius of the `SpellAreaOfEffect` circle an ability arms with — 0 for "a bare cursor".
 *
 * ONE answer for a spell and for an ITEM alike, because the question is the same one and so is
 * the data behind it: an item ability's row carries `Area1` in the same column a unit's does,
 * which is what makes the Staff of Negation (`AIds`, `Area1` 200) the Dispel Magic its Ubertip
 * says it is — "Dispels all magical effects IN A TARGET AREA" — and the Staff of Silence
 * (`AIse`, 225) the Dark Ranger's Silence. Read off the ability row rather than off a list of
 * item ids, so the Wand of Negation, the Rune of Dispel Magic (`APdi`, 800), the Amulet of
 * Recall, the Diamond of Summoning and the Horn of the Clouds all get their own circle for
 * free — and a custom map's staff gets one too.
 */
export function aoeCursorRadius(def: AbilityDef, level: AbilityLevel | undefined = def.levelData[0]): number {
  if (def.target !== "point" || NO_AOE_CURSOR.has(def.code)) return 0;
  return level?.area || 0;
}

/** `[Atol]` — "tree of life upgrade ability" (Units\NightElfAbilityFunc.txt). It has no button
 *  and no data worth the name: it exists to say what a Tree of Ages and a Tree of Eternity WEAR
 *  from the start of the upgrade on (MapViewerScene.collectTreeUpgradeFx) — three `Targetart` models, one on the origin and one in each hand. All three
 *  trees carry it (UnitAbilities.slk). Asked by its code, so a map's clone counts. */
export const TREE_UPGRADE_ABILITY = "Atol";

/** `[ARal]` Rally — the ability a building's Set Rally Point button IS. A building that trains
 *  anything gets the button by that alone (TechTree.producesUnits); this is the other door, for a
 *  structure that makes its units some other way and lists the row itself — the Goblin Tinker's
 *  Pocket Factory (`nfac`, `nfa1`, `nfa2`), which spawns its Clockwerk Goblins on a timer. Asked
 *  by code, so a map's own building that carries it is given the button too. */
export function carriesRally(abilityIds: readonly string[], reg: Pick<AbilityRegistry, "get"> | null | undefined): boolean {
  return !!reg && abilityIds.some((id) => reg.get(id)?.code === "ARal");
}

/**
 * Base codes a LATER PATCH introduced (src/patches/, docs/patches.md) that are the same ability
 * as a 1.30.4 code with the same row shape — folded onto it at the SLK boundary, so every rule
 * keyed on the old code (the corpse rules, the AI's casting table, the card) serves the new row
 * too. Blizzard mints a new code rather than editing the old one so custom maps keep the old
 * behaviour; what the new code does DIFFERENTLY is an `engine` entry of its patch.
 *
 *   `AUa2` Animate Dead (New), 2.0.3 — the raised keep their abilities (`[Uan3]` Data C)
 */
const LATER_CODE_TWINS: Readonly<Record<string, string>> = {
  AUa2: "AUan",
  // …and one 1.30.4 row of the same kind: `[Ahid]` "Shadow Meld (Akama)" is `Ashm` under a code
  // of its own — the same three columns (DataA "Fade Duration" 0.1, DataB "Day/Night Duration",
  // DataC "Action Duration"), the same `Order=ambush` and the same words ("allowing it to
  // Shadowmeld and remain unseen at night", NightElfAbilityStrings [Ahid]). Folded, every rule
  // the stance has (the night gate, the hold, tickMeld, tickAutoMeld) serves Akama's too.
  Ahid: "Ashm",
};

/** Ability behaviours we implement, keyed by base `code`. `target` tells the UI/
 *  sim how to aim it; `autocast` marks abilities that can toggle autocasting.
 *  Anything not listed here loads as data but is treated as passive/uncastable
 *  (so unknown custom abilities degrade gracefully rather than crash). */
export const KNOWN_ABILITIES: Record<string, { target: TargetType; autocast?: boolean }> = {
  // === Cargo holds (docs/transports.md) ===
  // The transport's own two buttons. Neither is a CAST — the card routes them to the hold's
  // orders (SimWorld.issueLoad / issueUnloadAt) rather than through issueCast — but their
  // target kinds are what draw the cursor: Load is aimed at a UNIT (`Aloa` targs
  // "ground,friend"), Unload All at a POINT ("Unloads all carried units at a target
  // location"), and the Entangled Gold Mine's Unload Instant at nothing. Listed here so a
  // Zeppelin's card wears them as live buttons instead of the passive art an unknown code gets.
  Aloa: { target: "unit" }, // Load (Zeppelin, ships — Slo3; the burrow's Sloa; the mine's Slo2)
  Adro: { target: "point" }, // Unload All at a point (Zeppelin; ships — Sdro)
  Adri: { target: "none" }, // Unload Instant (Entangled Gold Mine)
  // === Human heroes ===
  // -- Paladin --
  AHhb: { target: "unit" }, // Holy Light — heal ally / smite undead
  AHds: { target: "none" }, // Divine Shield — self invulnerability
  AHre: { target: "none" }, // Resurrection — raise dead allies from corpses
  AHad: { target: "passive" }, // Devotion Aura — +armour
  // -- Mountain King --
  AHtb: { target: "unit" }, // Storm Bolt — hammer: damage + stun
  AHtc: { target: "none" }, // Thunder Clap — PBAoE damage + slow
  ACtb: { target: "unit" }, // Hurl Boulder — the golems' Storm Bolt, under its own code (`Ctb1`)
  ACtc: { target: "none" }, // Slam — the golems' and Thunder Lizard's Thunder Clap, likewise (`Ctc1..4`; `ACt2` is its alias)
  AHbh: { target: "passive" }, // Bash — chance to stun on attack
  AHav: { target: "none" }, // Avatar — self-buff (HP/damage/immunity)
  // -- Archmage --
  AHbz: { target: "point" }, // Blizzard — channelled point AoE waves
  AHab: { target: "passive" }, // Brilliance Aura — +mana regen
  AHwe: { target: "none" }, // Summon Water Elemental
  // Mass Teleport — cast on a UNIT, not a spot: "Teleports <DataA1> of the player's nearby
  // units, including the Archmage, to a friendly ground unit or structure"
  // (`HumanAbilityStrings [AHmt]`), and its Func says the same from the other side —
  // "// The targeted unit shouldn't show an effect, so there is no Targetart." Its
  // `Rng1`=99999 + `Area1`=800 read as a point spell in the tables; the tables cannot tell.
  // (`Area1` is the radius around the CASTER that comes along, not anything at the target.)
  AHmt: { target: "unit" },
  // -- Blood Mage --
  AHfs: { target: "point" }, // Flame Strike — delayed point AoE burn field
  AHbn: { target: "unit" }, // Banish — debuff: slow + magic vulnerability
  AHdr: { target: "unit" }, // Siphon Mana / Life Drain — drain from target to caster
  AHpx: { target: "none" }, // Phoenix — summon a phoenix
  // === Orc heroes ===
  // -- Blademaster --
  AOwk: { target: "none" }, // Wind Walk — self invis + haste + bonus damage
  AOcr: { target: "passive" }, // Critical Strike — chance to multiply a swing
  AOmi: { target: "none" }, // Mirror Image — summon illusions of self
  AOww: { target: "none" }, // Bladestorm — self PBAoE damage field
  // -- Far Seer --
  AOfs: { target: "point" }, // Far Sight — reveal an area
  Andt: { target: "point" }, // Reveal (Goblin Laboratory) — the same, bought by a patron
  Afla: { target: "point" }, // Flare (Mortar Team) — "Launches a Dwarven flare above a target point"
  AOsf: { target: "none" }, // Feral Spirit — summon wolves
  ANwm: { target: "none" }, // Summon Prawns (the Lobstrok's `Aslp`), and the Scepter of the Sea's code
  AOcl: { target: "unit" }, // Chain Lightning — bouncing bolt
  AOeq: { target: "point" }, // Earthquake — point field: damage buildings + slow
  // -- Tauren Chieftain --
  AOsh: { target: "point" }, // Shockwave — line nuke
  AOae: { target: "passive" }, // Endurance Aura — +move & attack speed
  AOre: { target: "passive" }, // Reincarnation — revive on death
  AOws: { target: "none" }, // War Stomp — PBAoE damage + stun
  // -- Shadow Hunter --
  AOhw: { target: "unit" }, // Healing Wave — chained heal
  AOhx: { target: "unit" }, // Hex — transform/disable a target
  AOwd: { target: "point" }, // Serpent Ward — summon a ward
  AOvd: { target: "none" }, // Big Bad Voodoo — nearby allies invulnerable
  AOac: { target: "passive" }, // Command Aura — +attack damage
  // === Undead heroes ===
  // -- Death Knight --
  AUdc: { target: "unit" }, // Death Coil — heal undead / harm living
  AUdp: { target: "unit" }, // Death Pact — sacrifice a friendly unit to heal
  AUau: { target: "passive" }, // Unholy Aura — +move speed & hp regen
  // Animate Dead is the same corpse-eating family (`targs1 = air,ground,dead`) and is cast
  // the same way: pressed, then it sweeps `Area1` = 900 around the Death Knight for bodies.
  AUan: { target: "none" }, // Animate Dead — temporarily raise nearby corpses
  ACad: { target: "none" }, // Animate Dead (creep), and the Scroll of the Dead's
  // -- Lich --
  AUfn: { target: "unit" }, // Frost Nova — missile: AoE damage + slow on impact
  AUfu: { target: "unit", autocast: true }, // Frost Armor — +armour, slows attackers
  AUdr: { target: "unit" }, // Dark Ritual — sacrifice a summon for mana
  AUdd: { target: "point" }, // Death and Decay — point AoE % damage field
  // -- Dreadlord --
  AUav: { target: "passive" }, // Vampiric Aura — melee life steal
  AUsl: { target: "unit" }, // Sleep — disable a target (wakes on damage)
  AUcs: { target: "point" }, // Carrion Swarm — line nuke
  AUin: { target: "point" }, // Inferno — summon an infernal + impact damage
  // -- Crypt Lord --
  AUim: { target: "point" }, // Impale — line nuke + stun
  AUts: { target: "passive" }, // Spiked Carapace — bonus armour + return damage
  // Carrion Beetles' `targs1` is the single flag `dead`: it eats a CORPSE, and the Crypt Lord
  // finds his own inside `Rng1` = 900 the moment the button is pressed. Nothing to aim.
  AUcb: { target: "none" }, // Carrion Beetles — raise a beetle from the nearest corpse
  AUls: { target: "none" }, // Locust Swarm — self PBAoE life-drain field
  // === Night Elf heroes ===
  // -- Keeper of the Grove --
  AEer: { target: "unit" }, // Entangling Roots — root + DoT
  AEfn: { target: "point" }, // Force of Nature — turn the TREES at a point into treants
  AEah: { target: "passive" }, // Thorns Aura — return melee damage
  // Tranquility takes no target at all: `Rng1` is literally "-" in AbilityData.slk (no cast
  // range = nothing to aim at), and the rain falls on `Area1` = 900 around the Keeper. The
  // tooltip agrees — "Causes rains of healing energy to pour down in a large area" names no
  // target — and so does the button in the real game, which fires on the click.
  AEtq: { target: "none" }, // Tranquility — channelled heal field, centred on the caster
  // -- Priestess of the Moon --
  AHfa: { target: "unit", autocast: true }, // Searing Arrows — bonus fire damage on attack
  AEst: { target: "none" }, // Scout — summon a flying owl
  AEar: { target: "passive" }, // Trueshot Aura — +ranged attack damage
  AEsf: { target: "none" }, // Starfall — channelled PBAoE waves around the caster
  // -- Demon Hunter --
  AEmb: { target: "unit" }, // Mana Burn — burn mana + deal that much damage
  AEim: { target: "none" }, // Immolation — self damage field (toggle)
  AEev: { target: "passive" }, // Evasion — chance to dodge attacks
  // Channel — the generic SCRIPTED spell: the game casts it (aim, range, mana, cooldown, the
  // follow-through) and the map's own triggers do whatever it does, off the spell events. Its
  // aim is the ROW's, not the code's (`shapeChannel`); this entry only says "castable".
  ANcl: { target: "none" },
  // Attribute Bonus — the campaign's "+N to all stats" hero skill, learned per rank
  // (SimWorld.recomputeStats adds its Iagi/Iint/Istr like an item's). The skill every custom
  // map's "Stats" button is, and the base of DotA's Marksmanship.
  Aamk: { target: "passive" },
  AEme: { target: "none" }, // Metamorphosis — self transform buff
  // -- Warden --
  AEbl: { target: "point" }, // Blink — teleport a short distance
  AEfk: { target: "none" }, // Fan of Knives — PBAoE nuke
  AEsh: { target: "unit" }, // Shadow Strike — missile: damage + poison DoT + slow
  // Vengeance is not a passive — it SUMMONS: "Creates a powerful avatar that summons
  // invulnerable spirits from nearby corpses" (Ubertip), i.e. `Esv1` = 1 of `UnitID1 = espv`
  // (the Avatar of Vengeance) for `Dur1` = 180s. Filed as a passive it had no target type,
  // so the button could issue no order and the Warden's ultimate simply did nothing.
  AEsv: { target: "none" }, // Vengeance — summon the Avatar of Vengeance
  // === Neutral heroes ===
  // -- Naga Sea Witch --
  // Forked Lightning — a cone of bolts, but AIMED AT A UNIT: "Calls forth a cone of
  // lightning on a target enemy unit" (`NeutralAbilityStrings [ANfl]` Ubertip, level 1).
  // Its `Rng1`=600 + `Area1`=125 make it look like a point spell in the tables; they can't
  // tell the two apart, and the tooltip is the only thing in the data that can.
  ANfl: { target: "unit" },
  AHca: { target: "unit", autocast: true }, // Cold / Frost Arrows — slow on attack
  ANms: { target: "none" }, // Mana Shield — absorb damage into mana (toggle)
  ANto: { target: "point" }, // Tornado — summon a tornado
  // -- Dark Ranger --
  ANsi: { target: "point" }, // Silence — area silence
  ANba: { target: "unit", autocast: true }, // Black Arrow — bonus damage on attack
  ANch: { target: "unit" }, // Charm — take control of a target
  // === the Banshee (`uban` abilList = Aam2,Acrs,Aps2,Aiun) ===
  // Curse — an autocast with a manual aim (the Heal shape): `[Acrs] Order=curse` plus the
  // `Orderon=curseon`/`Orderoff=curseoff` pair, and `[uban] auto = Acrs` starts it switched ON.
  Acrs: { target: "unit", autocast: true },
  // Anti-magic Shell — the BASE CODE is `Aams`, not the `Aam2` rawcode the Banshee carries
  // (three rows share it: the two Reign of Chaos ones and the TFT pool). Cast on a friendly
  // unit or on herself (`targs1 = …,friend,self`). Gated on `Requires=Ruba`.
  Aams: { target: "unit" },
  // Possession — the ultimate. `Requires=Ruba` with `Requiresamount=2`, so it is the SECOND
  // level of Banshee Training that unlocks it. Its missile is real (`Missileart=…\\Possession\\
  // PossessionMissile.mdl`, homing at 1500), so the effect lands on impact like Storm Bolt's.
  Aps2: { target: "unit" },
  // -- Pandaren Brewmaster --
  ANbf: { target: "point" }, // Breath of Fire — line nuke
  ACbf: { target: "point" }, // Breath of Frost — the same wave, its own code (spells.ts `ACbf`)
  // Drunken Haze is thrown AT A UNIT and splashes: `targs1 = air,ground,enemy,organic,neutral`
  // with `Rng1` = 550, and its `Area1` = 200 is the spill around whoever it lands on — the
  // same shape as the Alchemist's Acid Bomb, which is the other half of the same throw. The
  // tooltip's "Drenches enemy units" is about the splash, not about aiming at the ground.
  ANdh: { target: "unit" }, // Drunken Haze — flask at a unit; slow + miss chance, splashed
  ANdb: { target: "passive" }, // Drunken Brawler — crit + evasion (passive)
  ANef: { target: "none" }, // Storm, Earth and Fire — summon three pandaren
  // -- Beastmaster --
  ANsg: { target: "none" }, // Summon Bear
  ANsq: { target: "none" }, // Summon Quilbeast
  ANsw: { target: "none" }, // Summon Hawk
  ANst: { target: "point" }, // Stampede — channelled point field
  // -- Pit Lord --
  ANrf: { target: "point" }, // Rain of Fire — point AoE waves
  ANht: { target: "none" }, // Howl of Terror — PBAoE enemy damage debuff
  ANca: { target: "passive" }, // Cleaving Attack — splash on attack
  ANdo: { target: "unit" }, // Doom — DoT curse
  // -- Goblin Tinker --
  ANsy: { target: "point" }, // Pocket Factory — summon a factory
  ANcs: { target: "point" }, // Cluster Rockets — point AoE
  ANeg: { target: "passive" }, // Engineering Upgrade (passive)
  ANrg: { target: "none" }, // Robo-Goblin — self transform buff
  // -- Firelord --
  ANia: { target: "unit", autocast: true }, // Incinerate — bonus fire damage on attack
  ANso: { target: "unit" }, // Soul Burn — DoT + silence
  // Summon Lava Spawn — NO target, exactly like Summon Water Elemental: `[ANlm]` order
  // `lavamonster` (the file says `slimemonster`) is an instant order and the Ubertip says only "Summons a Lava Spawn"; the
  // spawn appears beside the Firelord.
  ANlm: { target: "none" },
  ANvc: { target: "point" }, // Volcano — point field
  // -- Goblin Alchemist --
  ANhs: { target: "point" }, // Healing Spray — area heal
  ANab: { target: "unit" }, // Acid Bomb — DoT + armour reduction
  ANcr: { target: "none" }, // Chemical Rage — self haste buff
  ANtm: { target: "unit" }, // Transmute — kill a non-hero for gold
  // === Unit casters ===
  Ahea: { target: "unit", autocast: true }, // Priest Heal
  // The Obsidian Statue's two autocasts (`uobs` UnitAbilities = "Arpl,Arpm,Aave"). They are
  // NOT the Moon Well's `Ambt` — that is a battery a unit walks up to and drinks from, where
  // these two are a PULSE the statue sends out around itself, which is why the statue walks
  // with the army and the well does not. Essence of Blight is the important one: it is the
  // undead's only healing, and without it an undead army has to go home after every fight (see
  // docs/computer-plus.md and the `always` row in plus/races.ts).
  //
  // NO TARGET: the press is the cast. `UI\TriggerData.txt` files both orders as no-target ones —
  //     UnitOrderReplenishLife=1,unitordernotarg,`replenishlife`,…
  //     UnitOrderReplenishMana=1,unitordernotarg,`replenishmana`,…
  // — and both Ubertips say "to nearby friendly units". Read as a unit target, the button armed
  // a reticle to pick one ally for an area pulse. See spells.ts `replenishPulse`, and
  // `replenishRefusal` for the press (and the autocast) with nobody to restore.
  Arpl: { target: "none", autocast: true }, // Essence of Blight — restore life
  Arpm: { target: "none", autocast: true }, // Spirit Touch — restore mana
  Adis: { target: "point" }, // Dispel Magic — clear buffs, damage summons
  Ainf: { target: "unit", autocast: true }, // Inner Fire — +armour +damage
  Aslo: { target: "unit", autocast: true }, // Slow (Sorceress)
  // Invisibility (Sorceress) — a friendly ORGANIC unit, 300 range. NOT an autocast, and the
  // Func file settles it: `[Aivs]` carries `Order=invisibility` and no `Orderon`/`Orderoff`
  // pair at all, where `[Aslo]` right above it carries `slowon`/`slowoff`. Slow is the one
  // button on her card that arms itself.
  Aivs: { target: "unit" },
  Aply: { target: "unit" }, // Polymorph (Sorceress) — a sheep for Dur1 (see spells.ts, SimWorld.hexUnit)
  Ablo: { target: "unit", autocast: true }, // Bloodlust (Shaman) — +attack & move speed
  Aprg: { target: "unit" }, // Purge (Shaman) — strip buffs, slow enemy, destroy summons
  // Ensnare (Raider) — root a target (air pulled down). A TARGET spell, not an autocast:
  // `[Aens]` (OrcAbilityFunc) and `[ACen]` (NeutralAbilityFunc) both carry `Order=ensnare`
  // and no `Orderon`/`Orderoff` pair, which is what every autocast here has (see Slow above).
  Aens: { target: "unit" },
  Alsh: { target: "unit" }, // Lightning Shield (Shaman) — damaging shield around a unit
  Absk: { target: "none" }, // Berserk (Troll Berserker) — self: faster attack, +damage taken
  Aeye: { target: "point" }, // Sentry Ward (Witch Doctor) — summon a vision ward
  Ahwd: { target: "point" }, // Healing Ward (Witch Doctor) — summon a healing ward
  Asta: { target: "point" }, // Stasis Trap (Witch Doctor) — summon a proximity stun trap
  Aspl: { target: "unit" }, // Spirit Link (Spirit Walker) — link a group, share damage
  Aast: { target: "point" }, // Ancestral Spirit (Spirit Walker) — revive a Tauren corpse
  // Disenchant (Adcn) dispatches to the existing Adis handler (its code IS Adis).
  Aakb: { target: "passive" }, // War Drums (Kodo Beast) — damage aura (see AURA_BUFFS)
  // Disease Cloud — the Abomination's plague aura (`Aap1`) and the Plague Ward's own (`Aap2`),
  // both code `Aapl`, run by applyAuras off spells.ts's AURA_EFFECTS; and the Meat Wagon's
  // `Apts`, the cloud each shell leaves where it lands (SimWorld.attackWardOf). All three are
  // `Requires=Rupc` on the unit rows; the gate is the world's (unitMeets). Missing here, no unit
  // carried any of them and the research bought nothing at all.
  Aapl: { target: "passive" },
  Apts: { target: "passive" },
  Awar: { target: "passive" }, // Pulverize (Tauren) — chance for a splash on attack (sim hook)
  Aliq: { target: "passive" }, // Liquid Fire (Batrider) — on-attack building burn (sim hook)
  Auco: { target: "unit" }, // Unstable Concoction (Batrider) — suicide AoE vs air units
  Adev: { target: "unit" }, // Devour (Kodo Beast) — swallow & digest an enemy land unit
  ACdv: { target: "unit" }, // Devour (creep) — the dragons' and Dragon Turtle's own code for it
  Afzy: { target: "none", autocast: true }, // Frenzy — the quillbeasts' self-Bloodlust (Orderon/Orderoff)
  Assk: { target: "passive" }, // Hardened Skin — Mountain Giant / Dragon Turtle: ignore DataC of every attack
  ANpi: { target: "passive" }, // Permanent Immolation — the Infernal's fire, alight from birth
  Apig: { target: "passive" }, // Permanent Immolation (Graphic) — the same burn (world.ts PERMANENT_IMMOLATION)
  // Ghost (the Shade) and Permanent Invisibility — always invisible, fading back in `Dur1`
  // after an attack or a cast (world.ts PERMANENT_INVIS).
  Agho: { target: "passive" },
  Apiv: { target: "passive" },
  // Ghost (Visible) — the Sentry Ward's, the Healing Ward's and the Stasis Trap's: Ghost
  // without the invisibility. Other units walk through the body, it does not block a building
  // (DataB), and it is immune to morph effects (DataA) — world.ts GHOST_BODY.
  Aeth: { target: "passive" },
  // Spider Attack — the Crypt Fiend's and the ranged Nerubians': "This ability modifies the
  // unit's attack" and "Uses missile art and speed from the unit's attack" (UndeadAbilityStrings
  // / UndeadAbilityFunc). The spider it throws comes BACK (world.ts sendSpiderBack).
  Aspa: { target: "passive" },
  // Archimonde's (and Tichondrius's, Balnazzar's) — "Calls down multiple Infernals from the
  // sky." A channel at a point (spells.ts ANrc) …
  ANrc: { target: "point" },
  // …and Archimonde's "Opens a portal, allowing demons to step through and do Archimonde's
  // bidding." (spells.ts ANdp)
  ANdp: { target: "point" },
  // Stock abilities a custom map builds a HERO skill on, whose effect is the stock one plus
  // whatever the map's triggers add off the spell events. Dropped as unknown codes, every such
  // skill vanished from its hero (DotA: Spell Shield, Necromastery, Requiem of Souls, Darkness,
  // Purification, Guardian Angel, Spawn Spiderlings, Incapacitating Bite, Moon Glaive…). Aimed
  // as the stock rows aim them; an item code cast off a unit's own list runs the item's own
  // effect (SimWorld.resolveCast → applyItemAbility).
  AIdd: { target: "passive" }, // Defend (item) — on a unit, pierceTaken/magicTaken (Elune's Grace, Spell Shield)
  AIde: { target: "passive" }, // Item Armor Bonus
  // …and the rest of the item stat rows, so a unit whose TYPE lists one is born with it and gets
  // the bonus (SimWorld.itemBonuses, UNIT_STAT_CODES). Item-flagged, so none draws a button.
  AIab: { target: "passive" }, // Item Attribute Bonus (heroes only have attributes to raise)
  AIat: { target: "passive" }, // Item Attack Bonus — a Felguard's, a tower's
  AIas: { target: "passive" }, // Item Attack Speed Bonus
  AIms: { target: "passive" }, // Item Move Speed Bonus
  AIml: { target: "passive" }, // Item Life Bonus
  AImm: { target: "passive" }, // Item Mana Bonus
  Arel: { target: "passive" }, // Item Life Regeneration
  AIrm: { target: "passive" }, // Item Mana Regeneration
  AIsr: { target: "passive" }, // Item Spell Damage Reduction
  AIsb: { target: "passive" }, // Item Spell Bonus
  Amgl: { target: "passive" }, // Moon Glaive — the badge; the bounce is the weapon slot's (SimWorld.bounceOn)
  ANic: { target: "passive" }, // Incinerate
  ANde: { target: "passive" }, // Demolish
  Aphx: { target: "passive" }, // Phoenix morphing
  AIct: { target: "none" }, // Moonstone — artificial night
  AIha: { target: "none" }, // Area heal (Scroll of Healing)
  AIda: { target: "none" }, // Item area armor
  AUfa: { target: "unit" }, // Frost Armor
  ANbr: { target: "none" }, // Battle Roar
  ANpa: { target: "unit", autocast: true }, // Parasite (Orderon/Orderoff = autocast)
  Amls: { target: "unit" }, // Magic Leash / Aerial Shackles — a channelled hold (spells.ts)
  // Phase Shift — out of existence for Dur1 (spells.ts). An AUTOCAST (`Orderon=phaseshifton` /
  // `Orderoff`, "Right-click to deactivate auto-casting."), on from birth because `[efdr] auto = Apsh`
  // says so. What fires it is a blow, not an idle scan: SimWorld.tickStruckShifts.
  Apsh: { target: "none", autocast: true },
  // Spellbook — a button that opens a page of the abilities it holds (`bookSpells`); not a cast.
  Aspb: { target: "none" },
  ACrn: { target: "passive" }, // Reincarnation (creep) — the Centaur Khan / Sasquatch / Wendigo row
  ANin: { target: "point" }, // Inferno (creep/Pit Lord) — the Dreadlord's `AUin` under its own code
  Asal: { target: "passive" }, // Pillage — gold on building attacks (gated on the Ropg upgrade)
  Acpf: { target: "none" }, // Corporeal/Ethereal Form (Spirit Walker) — self toggle between forms
  // === ITEM abilities that must be AIMED ===
  // An item's behaviour is dispatched off its ability `code` in world.ts useItem, and most
  // item actives need no aiming at all (a potion drinks itself), so they stay out of this
  // table and load as "passive" — which is what makes the HUD fire them on the click. The
  // ones listed here are the ones the player has to point at something: without a row the
  // inventory button would fire them instantly at nothing.
  //
  // The STAVES (docs: Liquipedia Staff_of_Preservation / Staff_of_Sanctuary). Both take a
  // unit — `targs1 = ground,air,vuln,invu,player,neutral`, Rng1 700 — and send it home.
  ANpr: { target: "unit" }, // Staff of Preservation (`spre`) — teleport a unit to its own base
  ANsa: { target: "unit" }, // Staff of Sanctuary (`ssan`) — the same, plus a stun + heal-over-time
  //
  // …and the rest of them (issue #130). Every one of these aims was read out of the ITEM's
  // own Ubertip, per the standing rule in docs/abilities-audit.md: `Rng1` and `Area1` cannot
  // tell a point-target ability from a self-cast one, and two of these prove it — the Scroll
  // of Healing (`Area1` 600, `Rng1` 250) is "around the Hero" while the Wand of Negation
  // (`Area1` 200, `Rng1` 500) is "in a target area", and nothing but the words says which.
  //
  // A code NOT listed here loads as `passive`, and for an item that is exactly right: the
  // overwhelming majority of item actives (every potion) are aimed at nothing and fire on the
  // press. Only the ones the player must point at something need a row.
  AItb: { target: "none" }, // Dust of Appearance — reveals invisibles AROUND the hero
  AIta: { target: "point" }, // Crystal Ball — "Reveals a targeted area"
  AIrv: { target: "none" }, // Potion / Glyph of Omniscience — the whole map
  AIfa: { target: "point" }, // Flare Gun — "Reveals a target area on the map"
  AIdi: { target: "point" }, // Wand / Staff of Negation — "Dispels all magical effects in a target area"
  // Codes a LATER PATCH brought in (src/patches/, docs/patches.md) — rows a 1.30.4 install does
  // not have until the patch chain adds them.
  AIdg: { target: "unit" }, // Ritual Dagger (1.31.0) — sacrifice a friendly unit, heal around it
  Aaab: { target: "passive" }, // Sundering Blades (1.31.0) — more damage to one armour class (SimWorld.armorClassBonus)
  // The upgrade BADGES 1.32 hangs on a unit (`Ahri` Long Rifles, `Augf` Ghoul Frenzy, …): a
  // passive icon and nothing else — the research is what does the work. Gated by each row's
  // `Requires`, levelled by `rlev`, drawn off PASBTN art a 1.30.4 install derives (vfs/derivedArt.ts).
  APai: { target: "passive" },
  // Prioritize (1.32.9, the Gargoyle): a STANCE like Defend — on/off, its `Unart` shown while
  // on — so it rides the same flag. SimWorld.prioritizesAir is what the stance changes.
  Aatp: { target: "none", autocast: true },
  Aosl: { target: "unit" }, // Slow, the Orb of Slow's own (`AIno`, 2.0.2) — Aslo's row shape
  AIdc: { target: "unit" }, // Wand of Neutralization — a CHAIN, so it starts on a unit
  AIil: { target: "unit" }, // Wand of Illusion — "a double of the targeted unit"
  AIwb: { target: "unit" }, // Spider Silk Broach — "Binds a target enemy air unit"
  AIso: { target: "unit" }, // Soul Gem — "Traps the targeted enemy Hero"
  AIco: { target: "unit" }, // Scepter of Mastery — "the targeted non-Hero unit"
  AIpm: { target: "point" }, // Goblin Land Mines — "at a target point"
  AImo: { target: "point" }, // Monster Lure — the ward goes where you click
  AIbl: { target: "point" }, // the eight "Tiny" buildings — "Creates a X at a target location"
  Ablp: { target: "point" }, // Sacrificial Skull — "an area of Blight at a target location"
  AItp: { target: "point" }, // Scroll of Town Portal — click anywhere; the nearest hall answers
  AIrt: { target: "point" }, // Amulet of Recall — "units within the targeted area"
  AUds: { target: "point" }, // Diamond of Summoning — the same, with Kel'Thuzad's numbers
  Acyc: { target: "unit" }, // Wand of the Wind — Cyclone, "a target enemy unit"
  Aste: { target: "unit" }, // Wand of Mana Stealing — "from a target unit"
  Ashs: { target: "unit" }, // Wand of Shadowsight — "vision of a target unit"
  Acmg: { target: "unit" }, // Gloves of Spell Mastery — Control Magic, one summoned unit
  Aclf: { target: "point" }, // Horn of the Clouds — "an area of enemy towers"
  Amec: { target: "none" }, // Mechanical Critter — it arrives beside you
  Aret: { target: "none" }, // Tome of Retraining — nothing to aim at
  // === ORB EFFECTS the unit TYPE carries (src/sim/orbs.ts) ===
  // Attack modifiers, not casts: each rides the unit's own blows and competes with every
  // other orb for the one slot a blow has (see the priority ladder in orbs.ts). Listed here
  // for the same reason the passive derivations above are — a code this table omits is a
  // code no unit ever carries, so leaving one out silently switches the effect off for the
  // whole game rather than merely hiding a button.
  Aspo: { target: "passive" }, // Slow Poison — Dryad (`edry`), Hydra, Snap Dragon; `AIsz` is the item twin
  Aven: { target: "passive" }, // Envenomed Spears — Wind Rider (`owyv`, gated on `Rovs`); `ACvs` on creeps
  Apoi: { target: "passive" }, // Poison Sting; `Apo2` is Orb of Venom's half of the same effect
  Afbk: { target: "passive" }, // Feedback — Spell Breaker (`hspt`), Arcane Tower (`Afbt`, `hatw`)
  Afra: { target: "passive" }, // Frost Attack — Nerubian Tower, Halls of the Dead / Black Citadel
  Afrb: { target: "passive" }, // Frost Attack (long) — Frost Wyrm (`ufro`), the Blue Dragons
  Afak: { target: "unit", autocast: true }, // Orb of Annihilation — Destroyer (`ubsp`), 25 mana a shot
  AEpa: { target: "unit", autocast: true }, // Poison Arrows — the arrow-shaped poison
  // === Creep & neutral casters (issue: ability audit) ===
  // Each Data column's meaning below is the game's own, read from AbilityMetaData.slk's
  // `useSpecific` rows through WorldEditStrings.txt — not inferred from behaviour.
  Aroa: { target: "none" }, // Roar — PBAoE friendly damage buff (no Rng, Area 500)
  ANfb: { target: "unit" }, // Fire Bolt — missile: damage + stun (the creep Storm Bolt)
  ANfd: { target: "unit" }, // Finger of Death — single-target nuke
  Anhe: { target: "unit", autocast: true }, // Heal (creep) — Orderon/Orderoff = autocast
  Arej: { target: "unit" }, // Rejuvenation — hp (and mana) restored over time
  Acri: { target: "unit" }, // Cripple — slow move & attack, and cut the target's damage
  Afae: { target: "unit", autocast: true }, // Faerie Fire — armour reduction (Orderon/Orderoff)
  Auhf: { target: "unit" }, // Unholy Frenzy — attack speed at the cost of the target's life
  Aadm: { target: "unit", autocast: true }, // Abolish Magic — single-target dispel (Orderon/Orderoff)
  Asds: { target: "unit" }, // Kaboom! — the Goblin Sapper walks in and detonates (Rng 0)
  // Cannibalize — no target: the Ghoul eats whatever corpse is under its feet (Rng 50).
  Acan: { target: "none" },
  // === Upgrade-granted (issue #57) ===
  // Each of these carries `Requires=<upgradeId>` in its AbilityFunc row, so the tech graph
  // already gates it and the command card hides the button until the research lands — the
  // ability itself sits on the unit from birth, exactly as it does in WC3.
  //
  // Defend (Footman, `Rhde`) is a STANCE. The data says so: HumanAbilityFunc gives it an order
  // PAIR (`Order=defend` / `Unorder=undefend`) rather than a single cast order, which is the
  // same on/off shape as an autocast toggle — so it rides that flag. See defendStance().
  Adef: { target: "none", autocast: true },
  // Passive indicators whose EFFECT is the upgrade itself, not an ability: the button is a
  // "you have this now" badge (their art is PASBTN*, the passive button family). Bombs is the
  // `renw` weapon slot, Storm Hammers the `rasd` line spill, Barrage the `rtma` unit swap —
  // all three already land in the sim, so the badge and the behaviour agree. Barrage is also
  // read off the list: its row rides the rocket slot and spreads each volley over every flyer
  // in reach (World.fireBarrage).
  Agyb: { target: "passive" }, // Flying Machine Bombs (`Rhgb`)
  Asth: { target: "passive" }, // Storm Hammers (`Rhhb`)
  Aroc: { target: "passive" }, // Barrage (`Rhrt`) — World.fireBarrage
  // === Passives the SIM reads off the ability list ===
  // These cast nothing, but recomputeStats DERIVES a unit property from them, and a unit only
  // carries an ability that survives buildInitialAbilities — which keeps exactly what is
  // listed here. Leaving them out doesn't merely hide a button: it silently switches the
  // property off for every unit in the game. True Sight sat at radius 0 and magic immunity at
  // `false` for precisely that reason, each with a working derivation behind it and nothing
  // to derive from.
  //
  // They are genuine passive BUTTONS in WC3 too, the Devotion Aura shape — each carries its
  // own PASBTN art (PASBTNShadeTrueSight, PASBTNMagicalSentry, PASBTNMagicImmunity) and a
  // Buttonpos — so showing them on the card is authentic, not a side-effect.
  // Shadow Meld — the night elf racial. Self-cast (order `ambush`), night only; see the
  // handler in spells.ts. `Sshm` is the same code with a 0.1s fade instead of 1.5s.
  Ashm: { target: "none" },
  // Root/Unroot — the Ancients' stance toggle (`Order=root` / `Unorder=unroot`). Self-cast:
  // it takes no target, it just changes what the Ancient is. Aro1/Aro2 alias it.
  Aroo: { target: "none" },
  // Entangle Gold Mine (`Order=entangle`) — the Tree of Life's. targs1 is literally `_`: it
  // takes NO target, and the mine it wraps is whichever un-entangled one is inside Rng1=500.
  // What it creates is named on the row itself (UnitID1 = egol). See SimWorld.entangleMine.
  Aent: { target: "none" },
  // Replenish Mana and Life — the Moon Well pouring its own mana into a friendly organic unit
  // (`Order=replenish`, Orderon/Orderoff make it autocast). See SimWorld.tickReplenish.
  Ambt: { target: "unit", autocast: true },
  // Detonate (`Order=detonate`) — the Wisp destroys itself, dispelling and burning mana in
  // Area1 (300) around wherever it is standing when it goes off.
  //
  // It is AIMED, and the game's own trigger table is what settles it: `UI\TriggerData.txt`
  // files `detonate` under **`unitorderptarg`** — a point-target order —
  //
  //     UnitOrderDetonate=0,unitorderptarg,`detonate`,WESTRING_UNITORDERPTARG_DETONATE
  //
  // and it appears in NO `unitordernotarg` line, unlike the genuinely self-cast abilities
  // beside it (`UnitOrderRoar=0,unitordernotarg,`roar``, `UnitOrderCannibalize`).
  // AbilityData agrees from the other side: `Rng1` = 100 is a CAST RANGE, which a spell that
  // fires where it stands has no use for, and `Area1` = 300 is the blast the cursor draws.
  //
  // So the press arms the AoE cursor, the wisp walks to within 100 of the click, and the
  // blast is still centred on the WISP — "draining mana from each unit in an area around the
  // Wisp" (NightElfAbilityStrings `[Adtn]` Ubertip), not around the point. That distinction
  // is the whole ability: a pack of wisps sent at an enemy's casters arrives together, which
  // is impossible if each one pops the instant the button is pressed.
  Adtn: { target: "point" },
  // Eat Tree (`Order=eattree`) — an Ancient consumes a tree for a 500-hp heal over 30s.
  // Aimed at a POINT rather than at the tree itself: a tree is not a unit here, so the
  // handler takes the nearest one to the click that the Ancient can reach.
  Aeat: { target: "point" },
  // REPAIR, all four of it. It is one ability wearing four skins, and unusually the skins
  // are separate BASE CODES rather than aliases of one: `Arep` (Repair — the human `Ahrp`
  // derives from it, and the orc row IS it), `Arst` (Restoration, undead) and `Aren` (Renew,
  // night elf). All three carry the same two numbers, Rep1 "Repair Cost Ratio" 0.35 and Rep2
  // "Repair Time Ratio" 1.5 — a third of the building's price over half again its build time
  // (Liquipedia lists both on Renew's own card) — so a wisp mends at exactly a peasant's rate.
  //
  // Listing them here is what gives each race's worker its OWN button: the row's art, its
  // Buttonpos 1,1 and the autocast toggle its `Orderon`/`Orderoff` promise, in place of the
  // one hand-rolled Repair button they all used to share.
  //
  // They are NOT dispatched as spells. Repair is a JOB — it runs for as long as the building
  // is hurt and the owner can pay — so `ability:<code>` arms the ordinary repair order
  // (mapViewer.runCommand) and the autocast is ticked by SimWorld.tickRenew.
  //
  // What makes Renew the night elf one is its Targets Allowed: `Arep`/`Ahrp`/`Arst` all list
  // `nonancient` and `Aren` does not, so only a Wisp may mend an Ancient (repairRefusal).
  Arep: { target: "unit", autocast: true },
  Arst: { target: "unit", autocast: true },
  /** Unsummon (`Auns`) — targets `structure,player`, i.e. one of YOUR OWN buildings. Not an
   *  autocast: an Acolyte does not decide to dismantle your base. */
  Auns: { target: "unit" },
  // === Gather (issue: the Ghoul's card) ===============================================
  // The four harvest rows (isHarvestCode, data/races.ts). They are listed here for the same reason the
  // Fountains' auras are: `buildInitialAbilities` keeps only what this table names, so a
  // worker that does not carry its own harvest row has no button to draw — which is exactly
  // what left the GHOUL with a Build and a Repair it does not own and no Gather it does.
  //
  // `targs1` is `tree,alive,dead` (a trunk) for three of them and literally `_` for the
  // Acolyte's, whose target is a gold mine and not a unit at all — so the click is resolved
  // against the RESOURCE NODES rather than through the ordinary cast path, exactly as the
  // repair rows are resolved against buildings (mapViewer.runCommand → harvestAt).
  Ahar: { target: "unit" }, // Gather — Peasant, Peon: gold AND lumber
  Ahrl: { target: "unit" }, // Harvest Lumber — the Ghoul, lumber only
  Aaha: { target: "unit" }, // Acolyte Harvest — gold only, and only in a Haunted mine's ring
  Awha: { target: "unit" }, // Wisp Harvest — lumber in place, gold from inside the mine
  Aren: { target: "unit", autocast: true },
  // Call to Arms — the Human militia. `Amil` is the Peasant's own form toggle
  // (`Order=militia` / `Unorder=militiaoff`); `Amic` is the town bell on the hall
  // (`townbellon` / `townbelloff`) that rings for every Peasant within 2000. Both self-cast.
  Amil: { target: "none" },
  Amic: { target: "none" },
  // Web (`Aweb`) — the Crypt Fiend's, and the ONLY reason it needs saying here is that
  // without it there is no button: `Requires=Ruwb` already gates it (techMeets), the row
  // already sits on `ucry` from birth (`[ucry] abilList = Aweb,Aspa,Abur,Aiun`), and the
  // research was landing on an ability the card had been told to ignore. `Orderon=webon` /
  // `Orderoff=weboff` alongside `Order=web` make it an autocast with a manual aim, the Heal
  // shape. `ACwb` (creep) carries the same code. See the handler in spells.ts.
  Aweb: { target: "unit", autocast: true },
  // Burrow — the Crypt Fiend digs in (`Order=burrow` / `Unorder=unburrow`). A form toggle
  // between the two units the ability names; Abu2/Abu3/Abu5 alias it for the scarabs and the
  // Barbed Arachnathid. Its sibling morphs are listed below, each beside its own unit.
  Abur: { target: "none" },
  // The two DRUID forms, and they are the same row shape as every morph above — `DataA1` names
  // the normal body and `UnitID1` the alternate, which is the whole of what `morphToggle`
  // reads: `[Abrf]` edoc ⇄ edcm (Bear Form, `Order=bearform`, 25 mana, gated on `Redc` at rank
  // TWO — the Druid of the Claw's second training upgrade is what grants it), `[Arav]` edot ⇄
  // edtm (Raven Form, as the file spells its order; 50 mana, gated on `Redt`).
  //
  // They were missing, and their absence was invisible from the outside: `buildInitialAbilities`
  // keeps only what this table names, so the button never appeared and the alternate unit — a
  // Druid of the Claw in Bear Form, which is what the unit is FOR — could not be reached at
  // all. Issue #124 named Bear Form as the example of an ability the AI must use, which is what
  // turned it up.
  Abrf: { target: "none" },
  Arav: { target: "none" },
  // The Obsidian Statue's third button and the Destroyer's two actives (`[uobs] abilList =
  // Arpl,Arpm,Aave`, `[ubsp] abilList = Advm,Afak,Aave,Aabs,ACmi`). Destroyer Form is the
  // same form toggle as the two above, with a price and no way back (spells.ts `Aave`); Devour
  // Magic is aimed at the GROUND (`Area1` 200 at `Rng1` 600 — Liquipedia "Area Target"); Absorb
  // Mana at one of your own units (`targs1 = player`).
  Aave: { target: "none" },
  // STONE FORM (`[Astn]`, the Gargoyle) — ugar ⇄ ugrm, the last of the morph family to get a
  // button. The same row shape as Destroyer Form, the flyer that lands as a statue rather than
  // the statue that takes off; spells.ts `Astn` says what the row adds on top of the swap.
  Astn: { target: "none" },
  Advm: { target: "point" },
  Aabs: { target: "unit" },
  // The three REGENERATION auras — and the two Fountains, which are nothing else. A Fountain
  // of Health's whole ability list is `Avul,ACnr` and a Fountain of Mana's `Avul,ANre`
  // (Units\UnitAbilities.slk); those rows' base codes are `Aoar` and `Aarm`, which are also
  // the Witch Doctor's Healing Ward and the Marketplace statue's aura. Listed here because
  // `buildInitialAbilities` keeps only what this table names, and an aura a unit does not
  // carry is an aura nothing applies — which is exactly why the fountains did nothing.
  Aoar: { target: "passive" }, // Regeneration aura, life (Fountain of Health `ACnr`, Healing Ward)
  Aabr: { target: "passive" }, // Regeneration aura, life (the Marketplace statue) — 0.4% / 700
  Aarm: { target: "passive" }, // Regeneration aura, mana (Fountain of Mana `ANre`)
  // The TORNADO's three (`[ntor] abilList = Atdg,Atsp,Aasl` once 1.32.6 took Tornado Wander
  // off it). Passives on the summon, run by the world (SimWorld.tickTornado, AURA_BUFFS `Aasl`)
  // — and, like the fountains' auras above, dropped at the door unless named here, which left
  // the Naga Sea Witch's ultimate a harmless unit that could only walk about.
  Atdg: { target: "passive" }, // Building Damage Aura (Tornado) — 100/s under it, 14/s out to 650
  Atsp: { target: "passive" }, // Tornado Spin — tosses an enemy ground unit every 3 s
  Aasl: { target: "passive" }, // Slow Aura (Tornado) — −60% move speed, 600
  Agyd: { target: "passive" }, // Create Corpse — the Graveyard's hidden pulse (SimWorld.tickGraveyards)
  Atru: { target: "passive" }, // True Sight — the Shade (`ushd`), Rng1 900
  Adts: { target: "passive" }, // Magic Sentry — the four Human towers, Rng1 900, gated on `Rhse`
  Amim: { target: "passive" }, // Magic Immunity — Dryad, Faerie Dragon, Spirit Walker, nbel
  Arsk: { target: "passive" }, // Resistant Skin — Mountain Giant, Avatar of Vengeance, creeps
  // Spirit of Vengeance — the AVATAR of Vengeance's own ability, not the Warden's ultimate
  // that creates the Avatar (`AEsv`). AUTOCAST, and on by default: `Units\UnitAbilities.slk`
  // gives `espv` `abilList = ACmi,Asp1,ACrk,Avng` and `auto = Avng`, so the Avatar starts
  // raising spirits the moment it arrives without being told to. No target — `targs1 =
  // air,ground,dead` and the thing it wants is a CORPSE, which the player never clicks: the
  // Avatar finds one inside `Rng1` = 600 by itself (Liquipedia "Avatar of Vengeance": Cast
  // Type Autocast, Target Type No Target, Targets Allowed Dead).
  Avng: { target: "none", autocast: true },
  // Raise Dead (Necromancer) — the same shape, the same `targs1 = dead` with no target to
  // click, and autocast like the Avatar's. OFF by default (`unec` has `auto = _`), which is
  // the difference: the Avatar starts raising the moment it lands, a Necromancer waits to be
  // told. `ACrd` (creep) and `AIrd` (the Rod of Necromancy) carry this same base code.
  Arai: { target: "none", autocast: true },
  // The Meat Wagon's corpse cargo — three rows for one job (see spells.ts, the `Amel`/`Amed`
  // pair). `Amtc` is the HOLD and nothing else: no order, no button, just `DataA` = 8, the
  // capacity. It is listed here so the wagon actually carries the row — `buildInitialAbilities`
  // keeps only what this table names, and a capacity nothing carries is a capacity nobody can
  // read (the same trap the Fountains fell into, above).
  Amtc: { target: "passive" }, // Cargo Hold (Meat Wagon) — capacity 8
  Amel: { target: "none", autocast: true }, // Meat Load / "Get Corpse" — one body into the hold
  Amed: { target: "none" }, // Meat Drop / "Drop All Corpses" — the whole hold, where it stands
  // THE GOBLIN LAND MINE, both halves of it. `Units\UnitAbilities.slk` gives `nglm` exactly
  // `Amnx,Amin` and nothing else, so between them they are the whole gadget — and neither was
  // named here, which is why a mine in WarChasers sat in the open and could not be stepped on:
  // `buildInitialAbilities` keeps only what this table names, so the unit reached the sim with
  // an EMPTY ability list and both the hiding and the blast had nothing to read. (Exactly the
  // trap the Fountains and the Meat Wagon's hold fell into above.)
  Amin: { target: "passive" }, // Mine — exploding: hides the mine, then arms it (world.ts tickMine)
  // …and the blast it goes off with. `Amnx` and `Amnz` (the small and BIG mine) are both
  // `code = Adda` "AOE damage upon death", which is the code world.ts `deathBlast` looks for.
  Adda: { target: "passive" },
  // Exhume Corpses — passive, and gated: `[Aexh] Requires = Ruex`, the Slaughterhouse upgrade.
  // "Generates a Crypt Fiend corpse within the Meat Wagon every 15 seconds" (Liquipedia), and
  // the row says both halves — `Dur1` = 15 is the interval, `UnitID1 = ucry` the body. (It was
  // a Ghoul before 1.30.0 changed it; 1.30.4 data says Crypt Fiend.)
  Aexh: { target: "passive" },
  // `Adet` "Detect (Sentry Ward)": the Sentry Ward's own True Sight (`[oeye] abilList` lists the
  // alias `Adt1`, Rng1 1100) and the Gem of True Seeing's. Left out of this table for years as a
  // row no unit lists, it left every Sentry Ward in the game blind to the invisible.
  Adet: { target: "passive" },
  //
  // === The melee units' own buttons, and the campaign heroes' (docs/map-compatibility.md
  // "Stock abilities a map hands out") ===
  // Dropped as unknown codes, each of these left a STOCK unit short of a button it has in the
  // real game — the Mountain Giant's Taunt and War Club, the Huntress' Sentinel, the Spell
  // Breaker's Spell Steal, the Faerie Dragon's Mana Flare, the Phoenix's fire, every critter's
  // Wander — and a custom map that builds on them (Bleach vs One Piece, Balanced Hero Survival)
  // short of the skill. Aims are the Ubertips' (NeutralAbilityStrings, NightElfAbilityStrings…).
  // -- Mal'Ganis (the campaign Dreadlord) --
  ANdc: { target: "unit" }, // Dark Conversion — "Puts a target villager to sleep and converts it into a zombie."
  ANsl: { target: "unit" }, // Soul Preservation — "Puts a converted zombie into the nether-realm for later use."
  ANmo: { target: "point" }, // Monsoon — "a storm of lightning … in a small target area"
  // -- units --
  Atau: { target: "none" }, // Taunt (Mountain Giant) — the closest enemies attack him, in pulses
  Agra: { target: "point" }, // War Club (Mountain Giant) — `targs1 = tree`, the nearest trunk to the click
  Aesn: { target: "point" }, // Sentinel (Huntress) — `targs1 = tree`, "Send an owl to a nearby tree"
  // Spell Steal — autocast with a manual aim (`Orderon=spellstealon` / `Orderoff`), the Heal shape.
  Asps: { target: "unit", autocast: true },
  Apos: { target: "unit" }, // Possession — the pre-TFT Banshee row (`Aps2` is the TFT one)
  ANsu: { target: "none" }, // Submerge (Myrmidon, Royal Guard, Snap Dragon) — a form toggle, `Unorder=unsubmerge`
  Amfl: { target: "none" }, // Mana Flare (Faerie Dragon) — `Order=manaflareon` / `Unorder=manaflareoff`
  Asac: { target: "unit" }, // Sacrifice (Sacrificial Pit) — "Target an Acolyte to sacrifice it"
  Alam: { target: "unit" }, // Sacrifice (Acolyte) — "Target a Sacrificial Pit"; handed to the pit's Asac (issueCast)
  Acoi: { target: "none" }, // Mount Hippogryph / Pick up Archer — instant, the partner comes (Area1 900)
  Adec: { target: "none" }, // Dismount (Hippogryph Rider) — `Order=decouple`
  // Passives the sim reads off the list (the same trap as the Fountains: a code this table
  // omits is a code no unit carries, so the effect is off for the whole game).
  Apxf: { target: "passive" }, // Phoenix Fire — fires at a nearby enemy every `Cool1` (tickPhoenixFire)
  Assp: { target: "passive" }, // Spawn Spiderlings — on death, DataA of DataB (deathSpawns)
  Aspd: { target: "passive" }, // Spawn Spiders / Spawn Hydra — the same shape
  Afrz: { target: "passive" }, // Freezing Breath (Frost Wyrm, `Rufb`) — a struck building stops working
  Abof: { target: "passive" }, // Burning Oil (Demolisher, `Robf`) — the shell sets the ground alight
  Aflk: { target: "passive" }, // Flak Cannons (Flying Machine, `Rhfc`) — splash against air
  Afsh: { target: "passive" }, // Fragmentation Shards (Mortar Team, `Rhfs`) — more vs Unarmored/Medium
  Alit: { target: "passive" }, // Lightning Attack — the attack wears a lightning ribbon (`LightningEffect`)
  Agyv: { target: "passive" }, // Detect (Gyrocopter) — True Sight, Rng1 900
  Awan: { target: "passive" }, // Wander — the critters' (tickWander)
  Acha: { target: "passive" }, // Berserker Upgrade / Chaos / Tank Upgrade — becomes UnitID1 once `Requires` is met
  // Badges whose effect is the UPGRADE itself, as Bombs and Storm Hammers are above: Corrosive
  // Breath is `[Recb] renw 3` (the Chimaera's structure-only slot 1), Impaling Bolt the
  // Glaive Thrower's line spill (applySpill).
  Acor: { target: "passive" },
  Aimp: { target: "passive" },
  // Revenge (`[Arng]`) — a row with no tooltip, no data and no button art in any file, worn by
  // a campaign unit; nothing says what it does, so it is carried (a script can ask for it) and
  // does nothing on its own.
  Arng: { target: "passive" },
  // === Rows no stock unit, hero or item carries (docs/abilities-audit.md, its last 27) ===
  // Each is reached only when a map hands it out, so each is read off its own row and its
  // `AbilityMetaData.slk` column names (UI\WorldEditStrings.txt) and nothing else.
  Abdt: { target: "passive" }, // Burrow Detection (Flyers) — a detector, Rng1 900, DataA "Detection Type"
  Asod: { target: "passive" }, // Spawn Skeleton — on death, DataA "Number of Units" of DataB "Unit Type" (deathSpawns)
  Asla: { target: "passive" }, // Sleep Always — "Unit sleeps until awoken." (tickCreep)
  Aetl: { target: "passive" }, // Ethereal — "Ethereal creatures cannot attack … extra damage from Magic"
  Attu: { target: "passive" }, // Tank Turret — the weapon turns, not the body (beginSwing's facing gate)
  Achl: { target: "passive" }, // Chaos Cargo Load — a hold also admits `UnitID1` "Unit Type Allowed" (issueGarrison)
  // The five On Fire rows are the BUILDING FIRE: which race's `Xf??` flames a damaged body
  // wears (MapViewerScene.collectBuildingFire).
  Afir: { target: "passive" }, Afih: { target: "passive" }, Afin: { target: "passive" },
  Afio: { target: "passive" }, Afiu: { target: "passive" },
  ANmr: { target: "unit" }, // Mind Rot — "Drains <DataA1> mana from a target enemy unit over <Dur1> seconds."
  Adch: { target: "point" }, // Disenchant (Old) — "Removes all buffs from units in a target area." Area1 200
  // Replenish (Life & Mana) — "Replenish the life and mana of a target friendly unit." Aimed
  // (`UI\TriggerData.txt` files its order under `unitorderutarg`), with an `Orderon`/`Orderoff`.
  Arpb: { target: "unit", autocast: true },
  // Magic Defense — the Spell Breaker's pre-release stance, Defend's order PAIR
  // (`Order=magicdefense` / `Unorder=magicundefense`), so it rides the same flag (STANCE_CODES).
  Amdf: { target: "none", autocast: true },
  // The two OLD couple rows (EditorSuffix "(Old)"): AIMED at the partner (`unitorderutarg`
  // `mounthippogryph` / `loadarcher`, Rng1 100) where `Acoi` sends for the nearest one.
  Acoa: { target: "unit" }, // Mount Hippogryph — the Archer's
  Acoh: { target: "unit" }, // Pick up Archer — the Hippogryph's
  // The pre-release Siege Tank's pilot: `Atlp` is aimed at a unit of your own (`targs1 =
  // ground,player,…`, Rng1 80) and makes the tank a one-seat hold; `Atdp` puts the pilot down.
  Atlp: { target: "unit" },
  Atdp: { target: "none" },
  // Charge Gold and Lumber — "Charges the player a fixed amount of gold and lumber." DataA/DataB
  // are the Goblin Laboratory Reveal's own `Ndt1`/`Ndt2`, and its EditorSuffix-less name is
  // "Neutral Spell": a no-target press, on a unit of your own or a neutral building's door.
  AAns: { target: "none" },
  // Neutral Spies — `Nsp1` "Gold Cost per Structure", `Nsp2` "Lumber Cost per Use", `Nsp3`
  // "Detection Type", Dur1 10: every enemy structure shown to the side that paid.
  Ansp: { target: "none" },
  // Items. `AIri` is aimed at an ITEM (`targs1 = item`); the other four are carried or used up.
  AIri: { target: "unit" }, // Random Item — the item it is aimed at becomes another of its level
  AIdm: { target: "point" }, // Item Area tree/wall damage — the trees inside `Area1` of the point come down
  AIzb: { target: "passive" }, // Orb of Freezing — an orb: carried damage + air attack, `Bfre` on the blow
  AIaa: { target: "passive" }, // Item Permanent Damage Gain — a tome: `Iaa1` "Attack Modification" for good
  AIsi: { target: "passive" }, // Item Sight Range Bonus — `Isib` +500 sight while carried
  Asou: { target: "passive" }, // Item Soul Possession — the carrier wears `BIsv` ("This is the soul of a Hero.")
};

/**
 * The two STANCES that ride the autocast flag (Defend, and 1.32.9's Prioritize): on/off is the
 * unit's STATE, worn as the row's `Unart`, not a setting the unit casts by — so no autocast
 * sparkle and no AutoCastButtonClick. Keyed on the BASE code (the engine knows a stance by its
 * class), because the data shape alone cannot say it: 1.30.4's `[AHfa]` Searing Arrows is a
 * real autocast that still carries the legacy `Order=flamingarrows` / `Unorder=unflamingarrows`
 * pair instead of the `Orderon`/`Orderoff` every other autocast has, and reading "has an
 * Unorder" as "is a stance" took its sparkle away and flipped its button to the Off art.
 */
const STANCE_CODES: ReadonlySet<string> = new Set(["Adef", "Aatp", "Amdf"]);

/**
 * Is pressing this form toggle now the way BACK — a unit standing in the ability's alternate
 * form, of a toggle with an off-switch (`Unorder`) that is not a one-way door (Permanent)?
 *
 * That half is NOT A CAST as far as the cooldown goes: it neither waits for the clock nor starts
 * it. Classic.battle.net's Gargoyle page says so of the one toggle where it shows — Stone Form,
 * `Cool1` = 30 — in as many words: "Gargoyles can always leave Stone Form, but they must wait 30
 * seconds before returning to it a second time." The clock the ENTRY started runs on under the
 * statue and is what the Stone Form button shows once the Gargoyle is back in the air. Every
 * other toggle with an Unorder has no cooldown worth the name (Robo-Goblin's 1 s), so nothing
 * else moves; Ethereal Form is two abilities (`Aetf`/`Acpf`, each with its own 30) and no
 * Unorder, so it is not asked.
 *
 * Read off the unit TYPE so the command card (a renderer copy) and the sim ask the same thing.
 */
export function leavesForm(typeId: string, def: Pick<AbilityDef, "unOrder" | "levelData">): boolean {
  if (!def.unOrder) return false;
  return def.levelData.some((l) => (l.summon || l.dataStr?.[1]) === typeId && !(morphFlags(l) & MORPH_FLAG_PERMANENT));
}
export function isStance(def: Pick<AbilityDef, "autocast" | "unOrder" | "code">): boolean {
  return def.autocast && !!def.unOrder && STANCE_CODES.has(def.code);
}

/**
 * Aiming overrides keyed by the ability's own ROW ID rather than by its base `code`.
 *
 * Almost nothing needs this: an ability's aim is a property of what it does, and what it does
 * is its code. `AIrg` is the exception that forces the table, and it is a real one — the same
 * code is worn by two items that are aimed differently, and both say so in words:
 *
 *   `AIrl` Healing Salve             "Regenerates A TARGET UNIT'S hit points"   Rng1 500
 *   `AIsl` Scroll of Regeneration    "all friendly units IN AN AREA around your Hero"  Area1 600
 *   `AIpr` Clarity Potion            "Regenerates THE HERO'S mana"              neither
 *
 * Keying `AIrg` as a whole would make the Clarity Potion demand a target, or the salve fire
 * on the drinker. The sim resolves the same three shapes off `Area1`/`Rng1` at the effect end
 * (see SimWorld.applyItemAbility `AIrg`); this is the HUD's half of the same fact.
 */
export const ALIAS_TARGETS: Record<string, { target: TargetType; autocast?: boolean }> = {
  AIrl: { target: "unit" }, // Healing Salve — the one regeneration item you point at somebody
};

interface Row {
  string(key: string): string | undefined;
}

export class AbilityRegistry {
  // Per-map custom overlay from war3map.w3a (see src/data/objectData.ts), mirroring
  // UnitRegistry: get() checks it first; cleared on map change.
  constructor(
    private defs: Map<string, AbilityDef>,
    private custom = new Map<string, AbilityDef>(),
    /** Every `[B….]` buff section, by buff id — its icon, name, tooltip and persistent
     *  models. `AbilityDef.buffFx` is only buffid1's, which is right for the many abilities
     *  that apply one buff — but an ability may list SEVERAL and choose between them at cast
     *  time off its own numbers. The regeneration items are the clear case: `BIrg,BIrl,BIrm`
     *  is life-and-mana, life, mana, and which one a Healing Salve wears depends on whether
     *  DataB is 0. */
    private buffs = new Map<string, BuffDef>(),
    /** The ROWS each stock buff was read from (func + strings, by lower-cased id), kept so a
     *  map's `war3map.w3h` can lay its fields over them and re-read the buff the same way
     *  (objectData.ts applyMapBuffData) — a BuffDef keeps the parsed art, not the columns. */
    private buffSources = new Map<string, BuffSource>(),
  ) {}
  /** The map's own buffs (war3map.w3h): its custom `B00x` rows and its edits of stock ones,
   *  by lower-cased id. Asked before the install's, cleared with the rest of the overlay. */
  private customBuffs = new Map<string, BuffDef>();
  private customBuffSources = new Map<string, BuffSource>();
  /** The rows a buff is read from — the map's overlay if it has one, else the install's. */
  buffSource(buffId: string): BuffSource | undefined {
    const k = (buffId || "").split(",")[0]?.trim().toLowerCase() ?? "";
    return k ? (this.customBuffSources.get(k) ?? this.buffSources.get(k)) : undefined;
  }
  /** The (lower-cased) ids of every buff the map's overlay holds. */
  customBuffIds(): ReadonlySet<string> {
    return new Set(this.customBuffs.keys());
  }
  /** The install's rows for a buff, ignoring the map's overlay — what a custom buff starts from. */
  baseBuffSource(buffId: string): BuffSource | undefined {
    return this.buffSources.get((buffId || "").trim().toLowerCase());
  }
  /** Install the map's version of one buff (objectData.ts applyMapBuffData). */
  setCustomBuff(id: string, source: BuffSource): void {
    const k = id.toLowerCase();
    this.customBuffSources.set(k, source);
    this.customBuffs.set(k, buffDefOf(id, source));
  }
  /** The order strings of the abilities this edition does not have (rowInEdition). They are still an
   *  ability's orders, and no unit here has the ability: Reign of Chaos refuses "berserk", where a
   *  string nobody knows is taken for a move or a follow (Authority.isForeignAbilityOrder). */
  absentOrders: ReadonlySet<string> = new Set();
  /** `Units\AbilityMetaData.slk` — what each 4-char FIELD id ('Iatt', 'acdn', 'Rej1') is: which
   *  column, which Data slot. The routing a map's w3a edits go through (objectData.ts
   *  applyAbilityMods), kept for the run-time twin of those edits: a script writing ONE unit's
   *  or ONE item's ability field (`BlzSetAbility…Field`, objectData.ts writeAbilityField). */
  meta: MappedData | null = null;
  /** The persistent models a given buff id hangs on its holder ([] if unknown). */
  buffFx(buffId: string): BuffFx[] {
    return this.buff(buffId)?.fx ?? [];
  }
  /** The model a given buff id throws its holder onto (BuffDef.carrier), or null. */
  buffCarrier(buffId: string): BuffFx | null {
    return this.buff(buffId)?.carrier ?? null;
  }

  /**
   * Of an ability's own buff list, the row for the DOMAIN the target is in — the air twin for
   * a flyer, the ground twin for anything else.
   *
   * Two abilities in 1.30 list a pair like this, and both are the same spell aimed two ways:
   * Ensnare (`buffid1 = Bena,Beng`) and Web (`Bwea,Bweb`). Each pair is one buff wearing two
   * MODELS — `ensnareTarget.mdx` for a body standing on the ground, `ensnare_AirTarget.mdx`
   * for one in the air, with its own `chest,mount` attachment — and the ONLY thing in the data
   * that says which row is which is the strings file's `EditorSuffix`, " (Air)" / " (Ground)".
   *
   * Note the ORDER: the air row is listed FIRST in both. Taking `buffs[0]` — which is what
   * every other ability in the game wants, and what `buffIdOf` still does — therefore dressed
   * every ensnared Footman in the net meant for a Gargoyle's chest.
   *
   * Falls back to the first id, so a list with no such suffixes (every other ability) answers
   * exactly as it did before.
   */
  domainBuff(ids: readonly string[], flying: boolean): string {
    const want = flying ? "air" : "ground";
    for (const id of ids) {
      const suffix = this.buff(id)?.suffix.toLowerCase() ?? "";
      if (suffix.includes(want)) return id;
    }
    return ids[0] ?? "";
  }
  /** A buff's own row — icon/name/tooltip for the info panel's Status row.
   *
   *  Looked up CASE-INSENSITIVELY, because Blizzard's own data does not agree with itself:
   *  `AbilityData.slk` sends Unholy Frenzy to `BUhf` and Frost Nova's stun to `Bust`, while
   *  the sections that define them are `[Buhf]` and `[BUst]`. Two rows out of 194, and an
   *  exact match loses both — Unholy Frenzy's icon among them. */
  buff(buffId: string): BuffDef | undefined {
    if (!buffId) return undefined;
    const k = buffId.toLowerCase();
    return this.customBuffs.get(k) ?? this.buffs.get(k);
  }
  get(id: string): AbilityDef | undefined {
    return this.custom.get(id) ?? this.defs.get(id);
  }
  has(id: string): boolean {
    return this.custom.has(id) || this.defs.has(id);
  }
  get size(): number {
    return new Set([...this.defs.keys(), ...this.custom.keys()]).size;
  }
  all(): AbilityDef[] {
    return [...new Map([...this.defs, ...this.custom]).values()];
  }
  /** `UI\TriggerData.txt`'s `UnitOrder…` strings — every order the GUI can issue by name. */
  triggerOrders: string[] = [];
  /** Every string that IS an order: each ability's `Order`/`Orderon`/`Orderoff`/`Unorder` (the
   *  map's own rows included) and TriggerData's list — what `OrderId` answers for (jass/orders.ts
   *  learnOrderStrings). */
  orderVocabulary(): string[] {
    const out = new Set(this.triggerOrders);
    for (const d of this.all()) for (const o of [d.order, d.orderOn, d.orderOff, d.unOrder]) if (o) out.add(o.trim().toLowerCase());
    return [...out];
  }
  /** The base (install) def for `id`, ignoring the custom overlay — what a custom
   *  ability clones from. */
  base(id: string): AbilityDef | undefined {
    return this.defs.get(id);
  }
  setCustom(id: string, def: AbilityDef): void {
    this.custom.set(id, def);
  }
  clearCustom(): void {
    this.custom.clear();
    this.customBuffs.clear();
    this.customBuffSources.clear();
  }
}

const FUNC_FILES = [
  "Units\\HumanAbilityFunc.txt",
  "Units\\OrcAbilityFunc.txt",
  "Units\\UndeadAbilityFunc.txt",
  "Units\\NightElfAbilityFunc.txt",
  "Units\\NeutralAbilityFunc.txt",
  "Units\\CommonAbilityFunc.txt",
  "Units\\ItemAbilityFunc.txt",
  "Units\\CampaignAbilityFunc.txt",
];
const STRING_FILES = FUNC_FILES.map((f) => f.replace("Func", "Strings"));

/**
 * The rows whose Func file (or TriggerData) names an order the engine does NOT answer. Every
 * castable ability was given every order id the engine has on the 1.30.4 client, and these took
 * another (tools/abilities-lab, group L): a script that says `breathoffire` to a Frost Wyrm's
 * breath is refused, and one that says `breathoffrost` was refused here. `instead` is the file's
 * own word: a map that wrote an order of its own on the row keeps it.
 */
const ENGINE_ORDERS: Readonly<Record<string, { order: string; instead: readonly string[]; pair?: [string, string] }>> = {
  AUin: { order: "dreadlordinferno", instead: ["inferno"] },
  ANrc: { order: "rainofchaos", instead: ["rainoffire"] },
  ANlm: { order: "lavamonster", instead: ["slimemonster"] },
  ACbf: { order: "breathoffrost", instead: ["breathoffire"] },
  ACad: { order: "creepanimatedead", instead: ["animatedead"] },
  Anh1: { order: "creepheal", instead: ["heal"], pair: ["creephealon", "creephealoff"] },
  Anh2: { order: "creepheal", instead: ["heal"], pair: ["creephealon", "creephealoff"] },
  Arsw: { order: "ward", instead: ["serpentward"] },
  ACtn: { order: "ward", instead: ["serpentward"] },
  Adcn: { order: "dispel", instead: ["disenchant"] },
};

/** The second names of a cast: an ARROW ability aimed at one target by hand is `…targ` (the bare
 *  word only arms it), and the corpse raisers answer an order that wants no target by a name of its
 *  own, which is the one a script gives them (group L again). */
export function castOrderAlias(def: Pick<AbilityDef, "code" | "order">, order: string): boolean {
  switch (def.code) {
    case "AHfa":
    case "AHca": return order === `${def.order}targ`;
    case "Arai": return order === "instant";
    case "AUcb": return order === "carrionscarabsinstant";
    case "Avng": return order === "vengeanceinstant";
    default: return false;
  }
}

/**
 * The order string of an ability whose AbilityFunc row names none.
 *
 * `Order=` is how a trigger casts an ability by name (`IssueTargetOrder(u, "holybolt", t)`), and
 * almost every row carries it — but the order belongs to the ability CLASS, and five classes
 * leave it out of every row they have: Finger of Death (`ANfd` — both `[Afod]` and the creep's
 * `[ACf3]`), Siphon Mana (`AHdr`), Cold Arrows (`AHca`), Dark Portal (`ANdp`) and Rain of Fire
 * (`ANrc`). With no string to match, a script's order fell through to the generic "smart" and
 * became a FOLLOW: Extreme Candy War's `Delayed_Initialization_Triggers` orders its six Candy
 * Mages to `"fingerofdeath"` their barriers (a map clone of `ACf3`, beam and no damage), and ours
 * walked off their posts instead — across the rect `Basic_Movement_Alliance_Middle` watches, which
 * sends every Player 11 unit entering it down the middle lane.
 *
 * The strings are the game's own, from `UI\TriggerData.txt`, which files every ability TWICE
 * under one name — `HeroSkillFingerOfDeath=0,heroskillcode,'ANfd',…` (the class) and
 * `UnitOrderFingerOfDeath=0,unitorderutarg,\`fingerofdeath\`,…` (its order) — so joining the two
 * tables on that name is the class → order map, with nothing typed here. Only a row that has no
 * `Order` of its own takes one: where the Func file speaks, it wins.
 */
function fillIntrinsicOrders(defs: Map<string, AbilityDef>, vfs: DataSource): string[] {
  const bytes = vfs.rawBytes("UI\\TriggerData.txt");
  if (!bytes) return [];
  const skillCode = new Map<string, string>(); // "fingerofdeath" (the NAME) → "ANfd"
  const orderOf = new Map<string, string>(); // "fingerofdeath" (the NAME) → "fingerofdeath"
  for (const line of decodeGameText(bytes).split(/\r?\n/)) {
    const skill = /^HeroSkill(\w+)=\d+,heroskillcode,'(\w{4})'/.exec(line);
    if (skill) skillCode.set(skill[1].toLowerCase(), skill[2]);
    const order = /^UnitOrder(\w+)=\d+,unitorder\w+,`(\w+)`/.exec(line);
    if (order && !orderOf.has(order[1].toLowerCase())) orderOf.set(order[1].toLowerCase(), order[2].toLowerCase());
  }
  // Fire Bolt has an order on file (`UnitOrderFirebolt`) and no `HeroSkill` line, being no hero's:
  // the 1.30.4 client casts `ANfb` on it (tools/items-lab E).
  skillCode.set("firebolt", "ANfb");
  // …as it casts Devour Magic, whose row names no order either (tools/abilities-lab A 144).
  skillCode.set("devourmagic", "Advm");
  const byCode = new Map<string, string>();
  for (const [name, code] of skillCode) {
    const order = orderOf.get(name);
    if (order) byCode.set(code, order);
  }
  // …and the same file pairs an autocast's ON/OFF orders with its cast order, by name:
  //
  //     UnitOrderReplenish=0,unitorderutarg,`recharge`,…
  //     UnitOrderReplenishOn=1,unitordernotarg,`rechargeon`,…
  //     UnitOrderReplenishOff=1,unitordernotarg,`rechargeoff`,…
  //
  // A handful of autocast rows carry `Order` and no `Orderon`/`Orderoff` in AbilityFunc — the
  // Moon Well's `[Ambt]` (and its twin `Amb2`), Black Arrow `ANbs`, creep Frost Armor `ACfa` —
  // though the engine answers both orders for them, and the strings say so ("Right-click to
  // activate auto-casting", `[Ambt] Untip`). A script's order and a replay's
  // are read against the pair, so a row without it could not be switched by either.
  // Only for a row that IS an autocast and not a stance or an item: an item ability that
  // gained the pair would put a button on its carrier's card (mapViewer's `CARRIED_ONTO_SHEET`).
  const autoPairs = new Map<string, [string, string]>();
  for (const [name, order] of orderOf) {
    const on = orderOf.get(`${name}on`);
    const off = orderOf.get(`${name}off`);
    if (on && off && !autoPairs.has(order)) autoPairs.set(order, [on, off]);
  }
  for (const def of defs.values()) {
    if (!def.order) def.order = byCode.get(def.code) ?? "";
    const engine = ENGINE_ORDERS[def.id] ?? ENGINE_ORDERS[def.code];
    if (engine && (!def.order || engine.instead.includes(def.order))) {
      def.order = engine.order;
      if (engine.pair) [def.orderOn, def.orderOff] = engine.pair;
    }
    const pair = def.autocast && !def.isItem && !def.unOrder && !def.orderOn && !def.orderOff ? autoPairs.get(def.order) : undefined;
    if (pair) [def.orderOn, def.orderOff] = pair;
  }
  return [...new Set(orderOf.values())];
}

/**
 * An ability's ORDER belongs to its CLASS, so a row that states none answers to its class's.
 *
 * `AbilityData.slk` files every row under an `alias` and a `code`, and the code is the engine
 * class that implements it. The order strings live in the AbilityFunc files under the ALIAS —
 * and not every alias has a section there. `Amrf` "Raven Form (Medivh)" is the case that found
 * it: code `Arav`, normal form `nmed`, alternate `nmdm`, and no `[Amrf]` in any Func file, so
 * the row had no `Order` and no `Unorder` at all. Prologue01's closing scene is
 *
 *     call IssueImmediateOrderBJ( udg_Medivh, "unravenform" )   // the crow lands as a man
 *     …
 *     call IssueImmediateOrderBJ( udg_Medivh, "ravenform" )     // and leaves as a crow
 *
 * and both orders matched nothing: the Prophet delivered his lines as a hovering bird and
 * never took off. The engine has no such gap, because an order id is the CLASS's — every
 * `Arav` answers `ravenform`/`unravenform` whatever its row is called — so a row silent about
 * an order takes its class row's (`[Arav] Order=ravenform, Unorder=unravenform`). Where the
 * Func file speaks for the alias, it still wins.
 */
function inheritClassOrders(defs: Map<string, AbilityDef>): void {
  for (const def of defs.values()) {
    if (def.id === def.code) continue;
    const cls = defs.get(def.code);
    if (!cls) continue;
    if (!def.order) def.order = cls.order;
    if (!def.unOrder) def.unOrder = cls.unOrder;
    if (!def.orderOn) def.orderOn = cls.orderOn;
    if (!def.orderOff) def.orderOff = cls.orderOff;
  }
}

export function loadAbilityRegistry(vfs: DataSource): AbilityRegistry {
  const defs = new Map<string, AbilityDef>();
  const bytes = vfs.rawBytes("Units\\AbilityData.slk");
  if (!bytes) return new AbilityRegistry(defs);
  const data = new MappedData(decodeGameText(bytes));

  const func = new MappedData();
  const bareBuffTips = new Set<string>(); // buffs whose Buffubertip was written unquoted — see buffUbertip
  for (const p of FUNC_FILES) {
    const b = vfs.rawBytes(p);
    if (!b) continue;
    const text = decodeGameText(b);
    func.load(text);
    // A map in w3x2Lni's layout files its buff tips here (data/reforgedProfiles.ts).
    noteBareBuffTips(text, bareBuffTips);
  }
  for (const p of SKIN_FILES.ability) {
    const b = vfs.rawBytes(p);
    if (b) loadProfile(func, decodeGameText(b));
  }
  const strs = new MappedData();
  for (const p of STRING_FILES) {
    const b = vfs.rawBytes(p);
    if (!b) continue;
    const text = decodeGameText(b);
    strs.load(text);
    noteBareBuffTips(text, bareBuffTips);
  }
  backfillStrings(strs, func);
  // The player's own file over both (data/customKeys.ts), which is where an ability's whole
  // `Un*` family comes from too: `Unhotkey`, `Untip` and `Unbuttonpos` are three of the eleven.
  layCustomKeys(strs, func);

  const absentOrders = new Set<string>();
  for (const id of Object.keys(data.map)) {
    const r = data.getRow(id) as Row | undefined;
    if (!r) continue;
    if (!rowInEdition(num(r, "version", 0))) {
      const o = func.getRow(id) as Row | undefined;
      if (!isHarvestCode(str(r, "code"))) for (const k of ["Order", "Orderon", "Orderoff", "Unorder"]) absentOrders.add(o ? str(o, k).trim().toLowerCase() : "");
      continue;
    }
    const rawCode = str(r, "code") || id;
    const code = LATER_CODE_TWINS[rawCode] ?? rawCode;
    // Skip rows with no real code (SLK header/comment artefacts).
    if (!code || code.length < 2) continue;
    const levels = Math.max(1, num(r, "levels", 1));
    const f = func.getRow(id) as Row | undefined;
    const s = strs.getRow(id) as Row | undefined;
    const [bx, by] = f ? parseButtonPos(str(f, "buttonpos") || str(f, "researchbuttonpos")) : [0, 0];
    // The LEARN page reads `Researchbuttonpos` and nothing else: a skill that names none sits at
    // 0,0, the value an absent position has, rather than borrowing its cast-card `Buttonpos`.
    // DotA leaves it off the FIRST skill of many heroes (Shadow Shaman's Forked Lightning
    // `A010`: Buttonpos=0,2 and no Researchbuttonpos) because 0,0 is where that skill belongs —
    // borrowing put the hero's first skill on the bottom row. No stock MELEE hero relies on the
    // borrow: the seven stock hero skills without one are neutral and campaign rows.
    const [lx, ly] = f ? parseButtonPos(str(f, "researchbuttonpos")) : [0, 0];
    const [ux, uy] = f && str(f, "unbuttonpos") ? parseButtonPos(str(f, "unbuttonpos")) : [bx, by];
    // Aiming is a property of the CODE, with one family of exceptions: the item rows, where
    // Blizzard hung two different aims on one code. `ALIAS_TARGETS` is that override, keyed
    // by the row's own id — see its comment for the case that forces it.
    const known = ALIAS_TARGETS[id] ?? KNOWN_ABILITIES[code];
    const buffFx = buffFxOf(func, str(r, "buffid1"));

    const levelData: AbilityLevel[] = [];
    for (let L = 1; L <= levels; L++) {
      levelData.push({
        cost: num(r, `cost${L}`, levelData[L - 2]?.cost ?? 0),
        cooldown: num(r, `cool${L}`, levelData[L - 2]?.cooldown ?? 0),
        duration: num(r, `dur${L}`, levelData[L - 2]?.duration ?? 0),
        heroDuration: num(r, `herodur${L}`, levelData[L - 2]?.heroDuration ?? 0),
        castRange: num(r, `rng${L}`, levelData[L - 2]?.castRange ?? 0),
        area: num(r, `area${L}`, levelData[L - 2]?.area ?? 0),
        castTime: num(r, `cast${L}`, levelData[L - 2]?.castTime ?? 0),
        data: "abcdefghi".split("").map((c) => dataCell(r, `data${c}${L}`, L)),
        dataStr: "abcdefghi".split("").map((c) => str(r, `data${c}${L}`) || ""),
        buffs: (str(r, `buffid${L}`) || "").split(",").map((x) => x.trim()).filter(Boolean),
        summon: str(r, `unitid${L}`),
      });
    }

    defs.set(id, {
      id,
      code,
      isHero: num(r, "hero", 0) === 1,
      isItem: num(r, "item", 0) === 1,
      levels,
      reqLevel: num(r, "reqlevel", 0),
      levelSkip: num(r, "levelskip", 0),
      stealPriority: num(r, "priority", 0),
      checkDep: num(r, "checkdep", 1) !== 0,
      target: known ? known.target : "passive",
      targetFlags: normalizeTargetFlags(str(r, "targs1") || ""),
      autocast: !!known?.autocast,
      name: (s && str(s, "Name")) || id,
      icon: f ? artList(str(f, "art"))[0] ?? "" : "",
      icons: f ? artList(str(f, "art")) : [],
      researchIcon: f ? artList(str(f, "Researchart"))[0] ?? "" : "",
      hotkey: (s ? (str(s, "Hotkey").trim()[0] ?? "") : "").toUpperCase(),
      researchHotkey: (s ? (str(s, "Researchhotkey").trim()[0] ?? str(s, "Hotkey").trim()[0] ?? "") : "").toUpperCase(),
      buttonX: bx,
      buttonY: by,
      learnX: lx,
      learnY: ly,
      research: num(r, "hero", 0) === 1,
      tips: splitTips(s ? str(s, "Tip") : ""),
      uberTips: splitList(s ? str(s, "Ubertip") : ""),
      researchTip: rawTip(s ? str(s, "Researchtip") : ""),
      researchUberTip: rawTip(s ? str(s, "Researchubertip") : ""),
      unIcon: f ? str(f, "Unart") : "",
      unOrder: f ? str(f, "Unorder") : "",
      unHotkey: (s ? (str(s, "Unhotkey").trim()[0] ?? "") : "").toUpperCase(),
      unTip: rawTip(s ? str(s, "Untip") : ""),
      unUberTip: rawTip(s ? str(s, "Unubertip") : ""),
      unButtonX: ux,
      unButtonY: uy,
      levelData,
      missileArt: mdlPath(f ? str(f, "Missileart") : ""),
      missileSpeed: f ? Number(str(f, "Missilespeed")) || 0 : 0,
      missileArc: f ? parseFloat(str(f, "Missilearc").split(",")[0]) || 0 : 0,
      targetArts: mdlPathList(f ? str(f, "TargetArt") : ""),
      targetArt: mdlPath(f ? str(f, "TargetArt") : ""),
      targetAttach: (f ? str(f, "Targetattach") : "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
      // As many specs as there are models — or as `Targetattachcount` says, which for `[Asph]`
      // is MORE: one BloodElfBall worn three times (`Targetattach`/`1`/`2` = sprite,first/
      // second/third). The Avatar of Vengeance's `Asp1..6` pair one model with each point.
      targetAttaches: Array.from(
        { length: Math.max(mdlPathList(f ? str(f, "TargetArt") : "").length, f ? parseInt(str(f, "Targetattachcount"), 10) || 0 : 0) },
        (_, i) => (f ? str(f, i === 0 ? "Targetattach" : `Targetattach${i}`) : "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
      ),
      casterArt: mdlPath(f ? str(f, "Casterart") : ""),
      casterAttach: (f ? str(f, "Casterattach") : "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
      specialArt: mdlPath(f ? str(f, "SpecialArt") : ""),
      specialAttach: (f ? str(f, "Specialattach") : "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
      effectArt: mdlPath(f ? str(f, "Effectart") : ""),
      areaArt: mdlPath(f ? str(f, "Areaeffectart") : ""),
      effectSound: f ? str(f, "Effectsound") : "", // a SLK label, NOT a path — no mdlPath here
      effectSoundLooped: f ? str(f, "Effectsoundlooped") : "", // ditto — a label
      // The persistent buff model lives on the BUFF, not the ability: resolve
      // buffid1's own [B….] func section TargetArt (Banish → BanishTarget, an aura →
      // GeneralAuraTarget, Flame Strike → FlameStrikeDamageTarget). Verified 2026-07
      // against the real game data (docs/wc3-data-formats.md).
      buffFx: buffFx,
      buffArt: buffFx[0]?.path ?? "",
      buffEffectArt: mdlPath(buffField(func, str(r, "buffid1"), "Effectart")),
      buffSpecialArt: mdlPath(buffField(func, str(r, "buffid1"), "Specialart")),
      buffSpecialAttach: buffField(func, str(r, "buffid1"), "Specialattach").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean),
      // …and the EFFECT OBJECT the `EfctID1` column names (see AbilityDef.fxArt) — read
      // from the same AbilityFunc file through the same helper the buff uses.
      effectId: effectIdOf(str(r, "efctid1")),
      fxArt: mdlPath(buffField(func, str(r, "efctid1"), "Effectart")),
      fxSpecialArt: mdlPath(buffField(func, str(r, "efctid1"), "Specialart")),
      fxMissileArt: mdlPath(buffField(func, str(r, "efctid1"), "Missileart")),
      fxMissileSpeed: Number(buffField(func, str(r, "efctid1"), "Missilespeed")) || 0,
      fxMissileArc: Number(buffField(func, str(r, "efctid1"), "Missilearc")) || 0,
      fxTargetArt: mdlPath(buffField(func, str(r, "efctid1"), "Targetart")),
      fxLoopSound: buffField(func, str(r, "efctid1"), "Effectsoundlooped"), // a LABEL, not a path
      fxSound: buffField(func, str(r, "efctid1"), "Effectsound"),
      lightning: (f ? str(f, "LightningEffect") : "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean),
      animNames: (f ? str(f, "animnames") : "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
      // Order strings (AbilityFunc `Order`/`Orderon`/`Orderoff`) — how a trigger casts it.
      order: (f ? str(f, "Order") : "").trim().toLowerCase(),
      orderOn: (f ? str(f, "Orderon") : "").trim().toLowerCase(),
      orderOff: (f ? str(f, "Orderoff") : "").trim().toLowerCase(),
    });
  }
  for (const def of defs.values()) shapeRow(def);
  for (const id of UI_BUTTON_IDS) addUiButton(defs, id, func, strs);
  inheritClassOrders(defs);
  const triggerOrders = fillIntrinsicOrders(defs, vfs);

  // Index every buff section — its models (so an ability that lists several buffs can pick
  // the one its numbers call for) AND its icon/name/tooltip (the info panel's Status row).
  //
  // Buff ids are the `B….` space, but that is not the whole test: a `BuffID` column may name
  // something outside it, and Tranquility's does — `AEtq` lists `AEtr`, an ABILITY row, as its
  // buff. So every id the ability table actually points at is indexed too, or that buff has no
  // row and the panel falls back to art the game never shows there.
  //
  // A buff that hangs no model has no `[…]` section in AbilityFunc at all — the STRINGS file
  // still names it — which is why both files are consulted. Keys are lower-cased: see
  // AbilityRegistry.buff for the two rows whose case the data gets wrong.
  const referenced = new Set<string>();
  for (const def of defs.values()) for (const lvl of def.levelData) for (const b of lvl.buffs) referenced.add(b);
  // …and every EFFECT OBJECT (`EfctID1`, the `X….` space), so a map's war3map.w3h edit of one has
  // the install's row to lie over and its ability can be re-read (reReadAbilityEffectArt).
  for (const def of defs.values()) if (def.effectId) referenced.add(def.effectId);
  const buffs = new Map<string, BuffDef>();
  const sources = new Map<string, BuffSource>();
  for (const id of new Set([...Object.keys(func.map), ...Object.keys(strs.map)])) {
    if (id[0] !== "B" && !referenced.has(id) && !BUILDING_FIRE.test(id)) continue;
    if (buffs.has(id.toLowerCase())) continue; // the same row, in the other file's spelling
    // ONE row in two files that need not agree on its case: Command Aura's is `[BOac]` in
    // NeutralAbilityFunc.txt (the icon) and `[Boac]` in the strings (the words). Read by exact
    // name those were two half-rows under one lower-cased key, and the nameless-icon one won —
    // so the aura was on its hero and on nobody's Status row.
    const f = (func.getRow(id) ?? func.getRow(funcKey(func, id) ?? "")) as Row | undefined;
    const sKey = strs.getRow(id) ? id : (funcKey(strs, id) ?? "");
    const s = strs.getRow(sKey) as Row | undefined;
    if (!f && !s) continue;
    const source: BuffSource = { f, s, bareTip: bareBuffTips.has(sKey) };
    sources.set(id.toLowerCase(), source);
    buffs.set(id.toLowerCase(), buffDefOf(id, source));
  }
  const reg = new AbilityRegistry(defs, new Map(), buffs, sources);
  reg.triggerOrders = triggerOrders;
  absentOrders.delete("");
  reg.absentOrders = absentOrders;
  const metaBytes = vfs.rawBytes("Units\\AbilityMetaData.slk");
  if (metaBytes) reg.meta = new MappedData(decodeGameText(metaBytes));
  return reg;
}

/**
 * The SHOP'S MACHINERY — abilities that make a building a shop and are never a button on its
 * card, whatever art and words their rows carry. Keyed on the base `code`:
 *
 *   `Aneu` (and its twin `Ane2`) / `Aall` — the counter: radius, "Interaction Type" and the two
 *       flags that decide whether there is a Select User button at all (`SimWorld.shopInteract`).
 *       That button is drawn from `Anei` (see UI_BUTTON_IDS), never from these rows, whose own
 *       `Art` is `BTNSelectHeroOn.blp` — the red "?" placeholder.
 *   `Apit` "Shop Purchase Item" — that the shop deals in items (`canPawnAt`).
 *   `Asid` "Sell Items" / `Asud` "Sell Units" — that the shop keeps a scripted shelf of that
 *       kind (`SimWorld.sellsKind`). Their Ubertips say what they are: "Permits the sale of
 *       items." — a permission, not an order.
 *
 * A stock shop never shows them (the Marketplace's `abilList` is `Aneu,Asid,Avul,Asud,Apit` and
 * its card is its wares), and the sheet a unit is BORN with holds none of them, since none is a
 * KNOWN_ABILITIES code. They reached the card only through `UnitAddAbility`: Test of Balance
 * strips `Ane2,Asid,Asud,Apit` off its Sacred Pillar while a day is fought and gives them back
 * for the shop between days, and the pillar grew "Select Unit", "Sell Items" and "Sell Units"
 * buttons the real client never draws. They stay ON the sheet (that is how a shelf is granted);
 * only the card leaves them out.
 */
export const SHOP_MACHINERY_CODES: ReadonlySet<string> = new Set(["Aneu", "Aall", "Apit", "Asid", "Asud"]);

/** Command buttons the ENGINE draws that are not abilities: they have a `[…]` section in
 *  AbilityFunc/AbilityStrings (name, tooltip, hotkey, icon, buttonpos) but no row in
 *  AbilityData.slk, because nothing casts them and no unit lists them in `abilList`.
 *
 *  `Anei` — "Select User", hotkey U, `BTNSelectUnit.blp` at Buttonpos 3,2 — is the shop's
 *  purchaser button. Do NOT reach for `Aneu`/`Ane2` for its text: those are the real
 *  abilities that give a shop its radius and flags, and their names ("Select Hero" with
 *  hotkey H, "Select Unit" with U) are RoC-era leftovers. `Anei` is what TFT actually
 *  labels the button with. */
const UI_BUTTON_IDS = ["Anei"];

/** Synthesize a def for a UI-only button (see UI_BUTTON_IDS). Everything an ability would
 *  carry — levels, targets, effect art — is absent by construction; this is presentation. */
function addUiButton(defs: Map<string, AbilityDef>, id: string, func: MappedData, strs: MappedData): void {
  if (defs.has(id)) return; // a real ability row wins
  const f = func.getRow(id) as Row | undefined;
  const s = strs.getRow(id) as Row | undefined;
  if (!f && !s) return; // this install doesn't have it
  const [bx, by] = f ? parseButtonPos(str(f, "buttonpos")) : [0, 0];
  defs.set(id, {
    id,
    code: id,
    isHero: false,
    isItem: false,
    levels: 0,
    reqLevel: 0,
    levelSkip: 0,
    target: "passive", // nothing casts it; the host wires up what the click does
    targetFlags: [],
    autocast: false,
    name: (s && str(s, "Name")) || id,
    icon: f ? str(f, "art") : "",
    hotkey: (s ? (str(s, "Hotkey").trim()[0] ?? "") : "").toUpperCase(),
    researchHotkey: "",
    buttonX: bx,
    buttonY: by,
    learnX: bx,
    learnY: by,
    research: false,
    tips: splitTips(s ? str(s, "Tip") : ""),
    uberTips: splitList(s ? str(s, "Ubertip") : ""),
    researchTip: "",
    researchUberTip: "",
    unIcon: "",
    unOrder: "",
    unHotkey: "",
    unTip: "",
    unUberTip: "",
    unButtonX: bx,
    unButtonY: by,
    levelData: [],
    missileArt: "",
    missileSpeed: 0,
    missileArc: 0,
    targetArts: [],
    targetArt: "",
    targetAttach: [],
    casterArt: "",
    casterAttach: [],
    specialArt: "",
    specialAttach: [],
    effectArt: "",
    areaArt: "",
    effectSound: "",
    effectSoundLooped: "",
    buffFx: [],
    buffArt: "",
    buffEffectArt: "",
    buffSpecialArt: "",
    buffSpecialAttach: [],
    fxArt: "",
    fxSpecialArt: "",
    fxMissileArt: "",
    fxMissileSpeed: 0,
    fxMissileArc: 0,
    effectId: "",
    fxTargetArt: "",
    fxLoopSound: "",
    fxSound: "",
    lightning: [],
    animNames: [],
    order: "",
    orderOn: "",
    orderOff: "",
  });
}

/** Value of a tooltip-referenced column on ONE rank (`DataA1`, `Dur1`, `Cost1`, …) — every
 *  rank-indexed column an Ubertip may name. The caller has already picked the rank off the
 *  column's trailing digit (see src/data/tipRefs.ts), so the digit is stripped here. */
export function tipFieldValue(lvl: AbilityLevel, field: string): number | null {
  const f = field.toLowerCase().replace(/\d+$/, "");
  const dataIdx = "abcdefghi".indexOf(f.replace(/^data/, ""));
  if (f.startsWith("data") && dataIdx >= 0) return lvl.data[dataIdx] ?? null;
  switch (f) {
    case "dur":
      return lvl.duration;
    case "herodur":
      return lvl.heroDuration;
    case "cost":
      return lvl.cost;
    case "cool":
      return lvl.cooldown;
    case "area":
      return lvl.area;
    case "rng":
      return lvl.castRange;
    case "cast":
      return lvl.castTime; // "<AEsh,Cast1>" — Shadowmeld's own channel time
    default:
      return null;
  }
}

/** Hero level required to learn a given rank (1-based) of an ability — MiscGame's
 *  "baseReq + levelSkip*abilityLevel". Basics take the default 2-level skip (ranks
 *  at hero 1/3/5); ultimates carry reqLevel 6 directly. */
export function requiredHeroLevel(def: AbilityDef, rank: number): number {
  const skip = def.levelSkip > 0 ? def.levelSkip : gameNum("HeroAbilityLevelSkip");
  return Math.max(1, def.reqLevel) + skip * (rank - 1);
}

// AbilityStrings pack per-level Ubertips as a QUOTED, comma-separated list
// `"level 1","level 2","level 3"` — but the SLK reader strips the OUTER quotes,
// leaving `level 1","level 2","level 3`. Split on the `","` separator (not quote
// pairs — that matched the `","` gap and returned commas) and trim stray quotes.
// A single-level ability has no separator left, so it stays one entry — which is
// why this must NOT split on bare commas: an Ubertip sentence is full of them.
function splitList(v: string): string[] {
  if (!v) return [];
  return ranked(v.split(/",\s*"/).map((p) => rawTip(p)));
}

/**
 * A per-rank list keeps its PLACES. An entry a map emptied is that rank's entry — `Tip="","Permanent
 * Invisibility - [Level 2]",…` says rank 1 has no title — and dropping it slid every later rank
 * down one, so the rank the map had blanked wore rank 2's words (DotA's `A20L`, the invisibility
 * its Smoke of Deceit hands out: emptied at rank 1 precisely so that it shows no button). Only
 * the empties at the END go, which is what keeps a list of nothing an empty list.
 */
function ranked(parts: string[]): string[] {
  let end = parts.length;
  while (end > 0 && !parts[end - 1]) end--;
  return parts.slice(0, end);
}

// `Tip`, unlike `Ubertip`, is an UNQUOTED comma-separated list — one title per rank
// (`AHbz`: "|cffffcc00B|rlizzard - [|cffffcc00Level 1|r],…"). No stock Tip contains a
// literal comma, so a bare split is safe here and splitList's `","` rule is not.
function splitTips(v: string): string[] {
  if (!v) return [];
  return ranked(v.split(",").map((p) => rawTip(p)));
}

/**
 * A buff's extended tooltip is the FIRST ITEM of its value read as a list: it ends at the first
 * comma (Hive "Game & Editor — Facts Megathread" fact 34, measured on Reforged 3.0.x — which is
 * why a `<A000,Dur1>` placeholder cannot work in one). Quotes protect a comma, as they do in
 * every list these files hold, and every stock Buffubertip with a comma in it is quoted (34 of
 * them: "This unit is stunned; it cannot move, attack or cast spells."), so the cut reaches only
 * a value written BARE — a map's own strings file. mdx-m3-viewer's reader strips the quotes and
 * with them the difference, so `bare` is read off the file itself (noteBareBuffTips).
 */
function buffUbertip(v: string, bare: boolean): string {
  return rawTip(bare ? v.split(",")[0] : v);
}

/** Record, per section, whether its `Buffubertip=` value was written without quotes. A later
 *  file wins, as it does in the MappedData the value itself comes from. Lines are split as the
 *  reader splits them (`\r\n`), so the two never disagree about where a value ends. */
function noteBareBuffTips(text: string, bare: Set<string>): void {
  let section = "";
  for (const line of text.split("\r\n")) {
    const head = /^\[(.+?)\]/.exec(line);
    if (head) {
      section = head[1].trim();
      continue;
    }
    const m = /^buffubertip=(.*)$/i.exec(line);
    if (!m || !section) continue;
    if (m[1][0] === '"') bare.delete(section);
    else bare.add(section);
  }
}

// Keep the WC3 markup — it's the tooltip's formatting (src/ui/wc3Text.ts). Only the
// quotes the reader leaves on come off.
function rawTip(v: string): string {
  return v.replace(/^"|"$/g, "").trim();
}

/** A buff's `[B….]` section in the same AbilityFunc files (buffs live alongside
 *  abilities there). `buffId` may be a comma-list (multi-buff abilities); we take
 *  the first.
 *
 *  Matched CASE-INSENSITIVELY, because Blizzard's own data does not agree with itself about
 *  three of these ids — `AbilityData.slk` spells them one way and the section that defines
 *  them another, and an exact-case lookup silently returns nothing:
 *
 *    Unholy Frenzy   buffID1 = `BUhf`  →  `[Buhf]`   UnholyFrenzyTarget.mdl, overhead
 *    Sleep           buffID1 = `Bust`  →  `[BUst]`   SleepSpecialArt.mdl
 *    Spell Shield    buffID1 = `BNss`  →  `[Bnss]`   SpellShieldCaster.mdl, origin
 *
 *  Those Targetarts are the ONLY art each of those three spells has — the ability rows
 *  (`[Auhf]`, `[AUsl]`, `[ANss]`) name none at all — so a frenzied unit wore nothing over its
 *  head, a sleeping one had no Zzz and a shielded one no bubble. `AbilityRegistry.buff`
 *  already lowercases for exactly this reason; this is the other half of it. */
/** The twelve "Building Damage" effect rows (`Xfhs` … `Xful`: AbilityBuffData's
 *  `EFFECT_OnFire<Race>Sml/Med/Lrg`). No ability names them — the engine wears them on a
 *  damaged structure itself (MapViewerScene.collectBuildingFire) — so they are read in by id. */
const BUILDING_FIRE = /^Xf[hnou][sml]$/i;

function buffRow(func: MappedData, buffId: string): Row | undefined {
  const first = (buffId || "").split(",")[0]?.trim();
  if (!first) return undefined;
  return (func.getRow(first) ?? func.getRow(funcKey(func, first) ?? "")) as Row | undefined;
}

/** The real, correctly-cased section id for `id` in an AbilityFunc file, or undefined. The
 *  lowercase index behind it is built on the first miss and cached against the `MappedData`
 *  itself — every FUNC_FILES load has already happened by the time any row is read. */
const FUNC_KEYS = new WeakMap<MappedData, Map<string, string>>();
function funcKey(func: MappedData, id: string): string | undefined {
  let keys = FUNC_KEYS.get(func);
  if (!keys) {
    keys = new Map(Object.keys(func.map).map((k) => [k.toLowerCase(), k]));
    FUNC_KEYS.set(func, keys);
  }
  return keys.get(id.toLowerCase());
}

/** One art field off a buff's own row ("" if the buff or the field is absent). */
function buffField(func: MappedData, buffId: string, key: string): string {
  const row = buffRow(func, buffId);
  return row ? str(row, key) : "";
}

/** A buff's own persistent models, read from its `[B….]` section.
 *
 *  NOTE the buff row carries THREE distinct art fields, and they are not
 *  interchangeable: `Targetart` (worn while the buff lasts — this function),
 *  `Effectart` (played when the buff ENDS — see buffEffectArt), and `Specialart`
 *  (a proc, e.g. Frost Armor's chill on an attacker).
 *
 *  The buff row pairs a comma-list of models with one attach spec each:
 *    [Bblo]  Targetart = …\BloodlustTarget.mdl,…\BloodlustSpecial.mdl
 *            Targetattachcount = 2
 *            Targetattach  = hand,left      ← model 0
 *            Targetattach1 = hand,right     ← model 1
 *  So `Targetattach` is model 0's spec and `Targetattach<i>` is model i's — and each
 *  spec is ITSELF a comma-list of tokens ("hand" + "left"), not two attach points.
 *  Verified 2026-07 against the real game data (Bblo/BUts/Bbsk/BHds; docs/wc3-data-formats.md).
 */
function buffFxOf(func: MappedData, buffId: string): BuffFx[] {
  return buffFxOfRow(buffRow(func, buffId));
}
function buffFxOfRow(row: Row | undefined): BuffFx[] {
  if (!row) return [];
  const paths = str(row, "Targetart")
    .split(",")
    .map((p) => mdlPath(p))
    .filter(Boolean);
  // ONE model on several points is `Targetattachcount` larger than the list: Test of Balance dresses
  // `[Bbsk]`'s two hands (`Targetattachcount=2`) in a single SunderingBlades.mdl, and both wear it on
  // the real client (a 1.31 model: vfs/derivedArt.ts makes it for an older install). No stock buff
  // counts past its models.
  const points = paths.length ? parseInt(str(row, "Targetattachcount"), 10) || 0 : 0;
  for (let i = paths.length; i < points; i++) if (str(row, `Targetattach${i}`)) paths[i] = paths[0];
  return paths.map((path, i) => ({
    path,
    // Model 0 reads `Targetattach`, model i>0 reads `Targetattach<i>`.
    attach: str(row, i === 0 ? "Targetattach" : `Targetattach${i}`)
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean),
  }));
}

/**
 * The CARRIER a buff throws its holder onto — the one shape of buff row whose `Effectart` is
 * not "played when the buff ends" (buffEffectArt) but the thing the holder spends the buff
 * standing IN:
 *
 *     [Bcyc]  Effectart = Abilities\Spells\NightElf\Cyclone\CycloneTarget.mdl
 *             Targetattach = sprite,first          Effectsoundlooped = CycloneLoop
 *     [Bcy2]  Effectart = (the same)               Effectattach = sprite,first
 *     [Btsp]  Effectart = …\Tornado\TornadoElementalSmall.mdl   Effectattach = sprite,first
 *     [BUim]  Effectart = …\Impale\ImpaleHitTarget.mdl           Effectattach = sprite,first
 *
 * What gives it away is the attach naming a node the HOLDER does not have — no unit model
 * carries a "Sprite First Ref"; the EFFECT does. CycloneTarget.mdx hangs its `Sprite First Ref`
 * off `dummy move` (the lift: 0 → 440 through Birth, bobbing 440–580 through Stand, down with a
 * bounce at the end of Death) under `dummy spin` (a whole turn every 667 ms, on a global
 * sequence), and itself swings ~75 units off the axis through Stand — so a body hung there is
 * lifted to the top of the funnel, turned about itself AND carried round the funnel's top,
 * which is the whole of what a cycloned unit does on screen (parsed out of the install).
 *
 * `Bcyc` writes the attach as `Targetattach` where the other three write `Effectattach`; it has
 * no `Targetart` for a Targetattach to belong to, so the two mean the same thing here — and a
 * row that DOES carry a Targetart keeps its Targetattach for it (BUim's overhead stars).
 * These four are exactly the rows in the 1.30.4 AbilityFunc files with this shape.
 */
function buffCarrierOf(row: Row | undefined): BuffFx | null {
  if (!row) return null;
  const path = mdlPath(str(row, "Effectart"));
  if (!path) return null;
  const spec = str(row, "Effectattach") || (str(row, "Targetart") ? "" : str(row, "Targetattach"));
  const carry = spec.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (carry[0] !== "sprite") return null; // an ordinary end-of-buff Effectart (an unsummon)
  const loop = str(row, "Effectsoundlooped");
  return loop ? { path, attach: [], carry, loop } : { path, attach: [], carry };
}

// Effect-art fields are ".mdl" model paths (comma-lists sometimes). Take the
// first, normalise to the compiled ".mdx" the MPQ actually ships.
/** Every model in a comma-separated art field, normalised the same way `mdlPath` normalises
 *  the first one. See `AbilityDef.targetArts` for the field that needs the whole list. */
export function mdlPathList(v: string): string[] {
  return (v || "").split(",").map((p) => mdlPath(p)).filter(Boolean);
}

export function mdlPath(v: string): string {
  if (!v) return "";
  const pick = v.split(",")[0]?.trim();
  if (!pick) return "";
  const p = pick.replace(/\//g, "\\").replace(/\.mdl$/i, "");
  return /\.mdx$/i.test(p) ? p : `${p}.mdx`;
}

function parseButtonPos(v: string): [number, number] {
  const m = /(\d+)\s*,\s*(\d+)/.exec(v || "");
  return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : [0, 0];
}

/**
 * Channel (`ANcl`) — the one ability whose AIM and BUTTON are the row's rather than the code's.
 * `Units\AbilityMetaData.slk` names its six columns Ncl1..Ncl6 = DataA..DataF, and
 * `UI\UnitEditorData.txt` spells out the two enums:
 *
 *   DataA  Follow Through Time — the caster channels this long (SimWorld.channelDuration)
 *   DataB  [channelType]  0 instant, 1 unit target, 2 point target, 3 unit OR point target
 *   DataC  [channelFlags] bit 0 Visible, 1 Targeting Image, 2 Physical, 3 Universal, 4 Unique
 *   DataF  Base Order ID — the order string the cast answers to (and scripts order it by)
 *
 * It is how a custom map makes a spell its triggers carry out: DotA builds 183 of its hero
 * skills on it, and without it every one of them was missing from the hero. Read at rank 1, as
 * the editor's own aim and button are one per ability. "Unit or point" aims as a point spell —
 * a click on a unit still names the unit (the cast keeps its target), which is what the map's
 * `GetSpellTargetUnit` reads. Called again after a map's w3a edits (objectData), which may
 * rewrite any of these.
 */
/** Ability CLASSES the engine never draws a button for, whatever their row says. Keyed on the
 *  base `code`, so a map's copy of one is buttonless too.
 *
 *  `Apxf` Phoenix Fire: its 1.30.4 row has an `Art` (BTNMarkOfFire), `Buttonpos=0,2`, a Tip and
 *  an Ubertip, and the real 1.30.4 client still shows nothing in that cell or anywhere else on
 *  the Phoenix's card (only Spell Immunity 2,2 and Resistant Skin 3,2 — the developer's
 *  screenshot). Blizzard's own later data agrees: 1.32 gave the Phoenix a separate passive
 *  ICON, `Ahpe` "Phoenix" (EditorSuffix "(Icon)"), on that same 0,2 cell, with an Ubertip that
 *  describes Phoenix Fire. A badge on the fire's cell that explains the fire only makes sense if
 *  the fire itself never had a button. Drawing it put two buttons on 0,2, and the second one got
 *  pushed to 1,2. */
const ENGINE_BUTTONLESS: ReadonlySet<string> = new Set(["Apxf"]);

/** The row-shaped codes — Channel and the Spellbook — read their own columns into the def. Run
 *  by the loader and again after a map's w3a edits, which may rewrite any of them. */
export function shapeRow(def: AbilityDef): void {
  if (def.code === "ANcl") shapeChannel(def);
  else if (ENGINE_BUTTONLESS.has(def.code)) def.buttonHidden = true;
  else if (def.code === "Aspb") {
    // `spb1` "Spell List" — a comma list of ability ids, kept verbatim in dataStr.
    def.bookSpells = (def.levelData[0]?.dataStr[0] ?? "").split(",").map((s) => s.trim()).filter((s) => s.length === 4);
  }
}

export function shapeChannel(def: AbilityDef): void {
  const lvl = def.levelData[0];
  if (!lvl) return;
  const kind = lvl.data[1];
  def.target = kind === 1 ? "unit" : kind === 2 || kind === 3 ? "point" : "none";
  const flags = Number.isNaN(lvl.data[2]) ? 1 : lvl.data[2];
  def.buttonHidden = (flags & 1) === 0;
  const order = (lvl.dataStr[5] ?? "").trim().toLowerCase();
  if (order && order !== "-" && order !== "_") def.order = order;
}

/** An `Art` field as its icons, one per level (usually just the one). */
function artList(v: string): string[] {
  return v.split(",").map((a) => a.trim()).filter(Boolean);
}

/** The icon an ability shows at `level` — its own for that level when the row names one per
 *  level, else the last it names, else `icon`. */
export function iconAt(def: Pick<AbilityDef, "icon" | "icons">, level: number): string {
  const list = def.icons ?? [];
  // A map's object edit sets `icon` alone (data/objectData.ts), and then the list is the base
  // row's and no longer the ability's — the edit wins.
  if (!list.length || list[0] !== def.icon) return def.icon;
  return list[Math.max(0, Math.min(level, list.length) - 1)];
}

function str(row: Row, key: string): string {
  const v = row.string(key);
  return v === undefined || v === "-" ? "" : v;
}
/**
 * One Data cell. The table has TWO ways of saying "nothing here", and they are not the same:
 *
 *   "-"       the column is not this ability's — 3344 of the stock file's Data cells, every
 *             unused one. Read as NaN so a handler's own default can speak (`d()` in spells.ts).
 *   omitted   the cell is simply not in the file, which in an SLK is ZERO. The stock table
 *             does that for 13 rows; a map that ships its OWN `Units\AbilityData.slk`
 *             (docs/map-compatibility.md "A map that ships its own tables") does it for every
 *             value it zeroed, because an optimiser writes no cell for a 0.
 *
 * Reading the second as the first is how DotA's Decay — `[A15S] code = AHbz`, DataA 10 and
 * nothing else — dealt Blizzard's 30 damage a wave under six shards a second: every column the
 * map had set to nothing came back as the stock spell's number.
 *
 * Only for the four levels the SLK has columns for: a fifth level's cells are absent because
 * the FILE has no such column, and those are the object file's to fill (`applyAbilityMods`).
 */
const SLK_LEVELS = 4;
function dataCell(row: Row, key: string, level: number): number {
  const v = row.string(key);
  if (v === undefined || v === "") return level <= SLK_LEVELS ? 0 : NaN;
  return num(row, key, NaN);
}
function num(row: Row, key: string, fallback: number): number {
  const v = row.string(key);
  if (v === undefined || v === "-" || v === "") return fallback;
  const n = parseFloat(v);
  return Number.isNaN(n) ? fallback : n;
}
