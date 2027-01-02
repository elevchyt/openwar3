// WHAT A MAP'S SCRIPT DOES TO THE SCREEN, carried from the rules thread to the page
// (docs/rules-thread.md "A custom map's screen").
//
// Both ends run the map's `config()` and `main()`, so both start with the same effects, music,
// boards and handles. From there on only the thread's script runs. Everything it asks of the engine
// goes through one table (`EngineHooks`, jass/runtime.ts), so that table is where it is caught: a
// hook that draws, sounds or asks something of the player's machine is written down on the thread
// (`ScreenRecorder`) and called again on the page (`ScreenPlayer`). A hook that writes the WORLD is
// not: the world arrives in the match's own snapshots (docs/multiplayer.md).
//
// `SCREEN_HOOKS` and `RULES_HOOKS` between them name every hook that is not a plain question, and
// tools/tests/rules-relay-test.cjs fails for one that is in neither.

import type { EngineHooks, QuestObj, Runtime, TextTagObj } from "../jass/runtime";
import type { PictureKind } from "../jass/seatScreens";

/** The things a script makes and then speaks of by an id of the engine's. The two ends number them
 *  alike up to the end of `main()`; after it the page keeps a table of its own. */
type Thing = "effect" | "weather" | "splat" | "image" | "bolt" | "destructible" | "fog";

export interface Row {
  /** The hook answers the id of a new one of these… */
  makes?: Thing;
  /** …or its first argument is the id of one… */
  of?: Thing;
  /** …which is gone after this call. */
  ends?: true;
  /** Nothing on the thread reads what this one leaves behind: it is not run there. */
  pageOnly?: true;
  /** How ONE UNIT looks, by unit id: kept, and put on it again whenever it comes into sight. The
   *  answer is the slot this call fills, "" for a clip, which is played once. */
  look?: (args: unknown[]) => string;
  /** This moves the player's camera, or their selection: what the page says of its own is stale
   *  until it has done it too (`ScreenRecorder.newer`). */
  hand?: "camera" | "selection";
  /** This is ONE PLAYER'S: what is in front of them, what they may touch, what is in their ears. A
   *  player who JOINED a match is told of it by the host (game/mapScreen.ts `view`). The answer
   *  names the switch this call sets, which one that comes back is told again, or "" for what
   *  happens once. `a:b` is a switch of its own that setting `a` puts back. */
  seat?: (args: unknown[]) => string;
  /** Which argument is a unit that has to be there first. */
  unit?: number;
}

const slot = (name: string) => () => name;
const once = slot("");

/** The unit fields that are a picture (`RtsController.applyFieldOverrides`, and the height). */
export const LOOK_FIELDS = new Set(["scalingValue", "selectionScale", "animationRunSpeed", "flyHeight"]);

export const SCREEN_HOOKS: Partial<Record<keyof EngineHooks, Row>> = {
  // --- the camera, the cinematic panel, the selection ---
  applyCamera: { hand: "camera", seat: once }, setCameraTargetUnit: { hand: "camera", seat: once, unit: 0 }, resetToGameCamera: { hand: "camera", seat: once }, stopCamera: { hand: "camera", seat: once },
  cameraRotateMode: { hand: "camera", seat: once }, setCameraPosition: { hand: "camera", seat: once }, setCameraNoise: { seat: (a) => `noise:${String(a[0])}` }, setCameraBounds: { seat: slot("bounds") }, setSpacebarPoint: { seat: once },
  showInterface: { seat: slot("interface") }, enableUserControl: { hand: "selection", seat: slot("control") }, enableUserUi: { seat: slot("ui") }, enableSelection: { hand: "selection", seat: (a) => `select:${String(a[0])}` },
  selectUnit: { hand: "selection", seat: once, unit: 0 }, clearSelection: { hand: "selection", seat: once },
  displayCineFilter: { pageOnly: true, seat: slot("filter") }, setCinematicScene: { pageOnly: true, seat: once }, unitAddIndicator: { pageOnly: true, seat: once, unit: 0 },
  // --- sound: the thread has a board nobody hears, which knows how long everything lasts ---
  playSound: { seat: once }, stopSound: { seat: once }, moveSound: { seat: once },
  setMapMusic: { pageOnly: true, seat: slot("mapMusic") }, clearMapMusic: { pageOnly: true, seat: slot("mapMusic") }, playMusic: { pageOnly: true, seat: slot("music") }, stopMusic: { pageOnly: true, seat: slot("music") },
  resumeMusic: { pageOnly: true, seat: slot("music") }, playThematicMusic: { pageOnly: true, seat: once }, endThematicMusic: { pageOnly: true, seat: once }, setMusicVolume: { pageOnly: true, seat: slot("musicVolume") },
  setVolumeGroup: { pageOnly: true, seat: (a) => `volume:${String(a[0])}` }, resetVolumeGroups: { pageOnly: true, seat: slot("volume") },
  // --- things put into the world to be looked at ---
  addSpecialEffect: { makes: "effect" }, addSpecialEffectTarget: { makes: "effect" },
  destroyEffect: { of: "effect", ends: true }, removeEffect: { of: "effect", ends: true },
  setSpecialEffectPosition: { of: "effect" }, setSpecialEffectOrientation: { of: "effect" }, setSpecialEffectScale: { of: "effect" },
  setSpecialEffectColor: { of: "effect" }, setSpecialEffectAlpha: { of: "effect" }, setSpecialEffectTeamColor: { of: "effect" },
  playSpecialEffect: { of: "effect" }, specialEffectSubAnim: { of: "effect" }, setSpecialEffectTimeScale: { of: "effect" }, setSpecialEffectTime: { of: "effect" },
  addLightning: { makes: "bolt" }, moveLightning: { of: "bolt" }, setLightningColor: { of: "bolt" }, destroyLightning: { of: "bolt", ends: true },
  addWeatherEffect: { makes: "weather" }, enableWeatherEffect: { of: "weather" }, removeWeatherEffect: { of: "weather", ends: true },
  createUbersplat: { makes: "splat" }, showUbersplat: { of: "splat" }, setUbersplatRenderAlways: { of: "splat" }, destroyUbersplat: { of: "splat", ends: true },
  createImage: { makes: "image" }, showImage: { of: "image" }, setImageRenderAlways: { of: "image" }, setImageColor: { of: "image" },
  setImageConstantHeight: { of: "image" }, setImagePosition: { of: "image" }, setImageType: { of: "image" }, destroyImage: { of: "image", ends: true },
  createDestructable: { makes: "destructible" }, killDestructable: { of: "destructible" }, restoreDestructable: { of: "destructible" },
  setDestructableLife: { of: "destructible" }, setDestructableInvulnerable: { of: "destructible" }, setDestructableAnimation: { of: "destructible" },
  removeDestructable: { of: "destructible" }, showDestructable: { of: "destructible" },
  // --- the land, the light and the fog, which the page works out for itself ---
  setTerrainType: {}, setWaterBaseColor: { seat: slot("water") }, setSkyModel: { seat: slot("sky") }, setTerrainFog: { seat: slot("haze") }, resetTerrainFog: { seat: slot("haze") }, enableOcclusion: { seat: slot("occlusion") }, enableWorldFogBoundary: { seat: slot("boundary") },
  setDoodadAnimation: {}, setSingleDoodadAnimation: {}, changeMinimapTerrainTex: { seat: slot("minimap") }, setTerrainPathable: {}, setBlight: {},
  createFogModifier: { makes: "fog" }, fogModifierStart: { of: "fog" }, fogModifierStop: { of: "fog" }, destroyFogModifier: { of: "fog", ends: true },
  setFogState: {}, fogEnable: { seat: slot("fog") }, fogMaskEnable: { seat: slot("mask") }, cripplePlayer: {},
  // --- how a unit looks ---
  setUnitScale: { look: slot("scale") }, setUnitVertexColor: { look: slot("tint") }, setUnitTimeScale: { look: slot("rate") },
  setUnitFlyHeight: { look: slot("height") }, setUnitColor: { look: slot("colour") }, setUnitBlendTime: { look: slot("blend") },
  setUnitLookAt: { look: slot("gaze") }, resetUnitLookAt: { look: slot("gaze") },
  addUnitAnimationProperties: { look: (a) => `props:${String(a[1])}` }, setUnitField: { look: (a) => `field:${String(a[1])}:${String(a[3] ?? "")}` },
  setUnitAnimation: { look: slot("") }, queueUnitAnimation: { look: slot("") }, setUnitAnimationByIndex: { look: slot("") }, setUnitAnimationWithRarity: { look: slot("") },
  setUnitAltIcon: { look: slot("alt") }, waygateSetDestination: { look: slot("gate") }, waygateActivate: { look: slot("gateOn") },
  setUnitUseFood: { look: slot("food") }, shareUnitVision: { look: (a) => `eyes:${String(a[1])}` },
  setPlayerColor: {}, setPlayerNeutral: {}, setAltMinimapIcon: {},
  // --- the words, the icons and the rules a command card is drawn from ---
  setAbilityText: {}, setAbilityIcon: {}, setAbilityFace: {}, setItemExtendedTooltip: {}, setItemText: {}, setAbilityField: {}, editItemAbility: {},
  setItemDroppable: {}, setItemPawnable: {}, setItemDropOnDeath: {}, setTypeSlots: {}, setAllTypeSlots: {},
  setPlayerTechMaxAllowed: {}, setPlayerAbilityAvailable: {}, setPlayerAlliance: {},
  // --- the console and the game around the match ---
  setAllyColorFilter: { seat: slot("allyColor") }, enableMinimapFilterButtons: { seat: slot("minimapButtons") }, setReservedHeroButtons: { seat: slot("heroButtons") }, disableRestartMission: {}, setGameDifficulty: {},
  forceUiKey: { pageOnly: true, seat: once }, displayLoadDialog: { pageOnly: true }, displayChatMessage: { pageOnly: true, seat: once },
  endGame: { pageOnly: true }, restartGame: { pageOnly: true }, changeLevel: { pageOnly: true }, forceCampaignSelect: { pageOnly: true },
  customCampaignButton: { pageOnly: true }, saveGame: { pageOnly: true }, loadGame: { pageOnly: true },
};

/** The rest of the hooks that DO something: the world's, whose state the snapshots carry, and the
 *  few that have another way to the page (the lines and pings of game/mapScreen.ts, the frames of
 *  compat/frameWire.ts, the preload folder). */
export const RULES_HOOKS = new Set<string>([
  "createUnit", "storeUnit", "restoreUnit", "setResourceAmount", "setUnitAcquireRange", "setUnitCanSleep", "wakeUnit", "setUnitState", "removeUnit",
  "unitLeftGame", "killUnit", "hideUnit", "setUnitPosition", "setUnitFacing", "setUnitOwner", "pauseUnit", "pauseUnitEx", "setUnitMoveSpeed", "setUnitTurnSpeed",
  "unitAddAbility", "unitRemoveAbility", "unitMakeAbilityPermanent", "setUnitAbilityLevel", "selectHeroSkill", "resetUnitCooldown", "setHeroLevel", "setHeroXp",
  "addHeroXp", "modifySkillPoints", "setHeroAttribute", "suspendHeroXp", "damageTarget", "damagePoint", "stripHeroLevel", "setXpHandicap", "setPlayerHandicap",
  "pauseTimedLife", "setUnitClassification", "removeBuffs", "createCorpse", "pauseCompAi", "unitDisableAbility", "unitHideAbility", "endUnitAbilityCooldown",
  "setUnitExploded", "startUnitAbilityCooldown", "reviveHero", "applyTimedLife", "setUnitStat", "createItem", "removeItem", "setItemCharges",
  "setItemInvulnerable", "setItemLife", "setItemPosition", "unitAddItem", "unitRemoveItem", "unitRemoveItemFromSlot", "unitDropItemPoint", "unitDropItemSlot",
  "unitDropItemTarget", "unitUseItem", "addToStock", "removeFromStock", "setUnitInvulnerable", "setUnitPathing", "setPlayerState", "setUnitName", "setTimeOfDay",
  "setTimeOfDayScale", "suspendTimeOfDay", "createBlightedGoldMine", "startMeleeAI", "commandAi", "startCampaignAI", "guardPosition", "lockGuardPosition",
  "removeAllGuardPositions", "setPlayerTechResearched", "playerGameOver", "pauseGame", "setDawnDusk", "setGameSpeed", "suspendDecay",
  "setConstructionProgress", "setUpgradeProgress", "setUnitIgnoreAlarm", "setUnitSleepPerm", "setUnitRescuable", "setUnitRescueRange", "setUnitPropWindow",
  "cancelTimedLife", "interruptAttack", "addToAllStock", "removeFromAllStock", "cheat", "doNotSaveReplay", "setPlayerOnScoreScreen", "setPlayerTaxRate",
  "queueUnitOrder", "clearUnitOrders",
  "displayText", "clearText", "pingMinimap", "hideOriginFrames", "setConsoleBackdropVisible", "preloadWrite",
]);

/** The hooks a player who JOINED the match is told of (`Row.seat`). */
export const SEAT_HOOKS: ReadonlyMap<string, Row> = new Map(Object.entries(SCREEN_HOOKS).filter(([, row]) => row.seat));

/** The rows of a match played alone: there is nobody to tell in a multiplayer game. */
const ALONE = new Set(["disableRestartMission", "setGameDifficulty"]);
/** …and the hooks that put something into the world to be looked at, or change how it looks: what a
 *  joined player is sent by game/mapPicture.ts. All the rest of what the page is sent. */
export const PICTURE_HOOKS: ReadonlyMap<string, Row> = new Map(
  Object.entries(SCREEN_HOOKS).filter(([name, row]) => !row.seat && !row.pageOnly && !ALONE.has(name)),
);
/** …told apart for the script's runtime, which knows none of them by name (jass/seatScreens.ts). */
export const PICTURE_KINDS: ReadonlyMap<string, PictureKind> = new Map(
  [...PICTURE_HOOKS].map(([name, row]) => [name, (row.makes ?? row.of) === "destructible" ? "world" : row.makes ? "makes" : "draws"]),
);

/** One call on its way: the hook, what it was given, the id it answered, and for a destructible the
 *  body and the tree the world gave it. */
export type ScreenCall = [name: string, args: unknown[], made?: number, link?: [body: number, tree: number]];

/** Names that are no hook: the script's own tables, sent whole when they change. */
export interface ScreenTables {
  $tags: TextTagObj[];
  $quests: { quests: QuestObj[]; revision: number; flashes: number };
  $trackables: Array<[handle: number, effect: number]>;
  $ledgers: unknown;
  /** Units with a look on record that have left the game. */
  $gone: number[];
  // --- the same things in a multiplayer game, where only the news of them is sent (game/mapPicture.ts) ---
  $tagged: TextTagObj[];
  $untagged: number[];
  $questlog: { order: number[]; changed: QuestObj[]; flashes: number };
  /** Everything follows from the start: what is here of it goes, all but the floating texts `main()` made. */
  $reset: number[];
}

const copied = (v: unknown): unknown => (v !== null && typeof v === "object" ? structuredClone(v) : v);

type Hook = (...args: unknown[]) => unknown;

/** THE THREAD: the script's table of hooks, with everything the page has to do as well noted. */
export class ScreenRecorder {
  private calls: ScreenCall[] = [];
  /** The batch being filled, and the last ones that moved the camera and the selection. */
  private batch = 1;
  private readonly moved = { camera: 0, selection: 0 };
  /** `main()` runs at both ends, so of it only the units' looks are kept (one in the fog leaves the
   *  page's world, and comes back without them). */
  private live = false;
  private readonly dressed = new Set<number>();
  private last = { tags: 0, quests: 0, flashes: 0, trackables: 0, ledgers: "[]" };

  constructor(
    /** The body and the tree a destructible has in the world, 0 for neither. */
    private readonly linkOf: (destructible: number) => [number, number],
  ) {}

  wrap(hooks: EngineHooks): EngineHooks {
    const table = hooks as unknown as Record<string, Hook | undefined>;
    const out: Record<string, Hook | undefined> = { ...table };
    for (const [name, row] of Object.entries(SCREEN_HOOKS) as Array<[string, Row]>) {
      const run = table[name];
      if (!run) continue;
      out[name] = (...args) => {
        if (!this.live && !row.look) return run(...args);
        const given = args.map(copied); // …before the hook has it: `playSound` writes on its sound
        const made = row.pageOnly && this.live ? undefined : run(...args);
        if (row.look) this.dress(name, given, row.look(args));
        else if (!row.makes) this.note(name, given, row.of === "destructible" ? this.linkOf(args[0] as number) : undefined, row.hand);
        else if (typeof made === "number" && made >= (row.makes === "destructible" ? 1 : 0)) {
          this.calls.push([name, given, made, ...(row.makes === "destructible" ? [this.linkOf(made)] : []) as [[number, number]?]]);
        }
        return made;
      };
    }
    return out as unknown as EngineHooks;
  }

  private note(name: string, args: unknown[], link: [number, number] | undefined, hand?: "camera" | "selection"): void {
    if (hand) this.moved[hand] = this.batch;
    this.calls.push(link ? [name, args, undefined, link] : [name, args]);
  }

  private dress(name: string, args: unknown[], slotOf: string): void {
    if (name === "setUnitField" && !LOOK_FIELDS.has(args[1] as string)) return;
    if (!this.live && !slotOf) return; // a clip begun in `main()` is running on the page already
    this.dressed.add(args[0] as number);
    this.calls.push([name, args]);
  }

  /** The engine did this one by itself, on the script's behalf. */
  add(name: keyof EngineHooks, ...args: unknown[]): void {
    if (!this.live) return;
    if (SCREEN_HOOKS[name]?.look) this.dress(name, args, "engine");
    else this.note(name, args, undefined);
  }

  /** `main()` is behind us: what it gave the units goes first, marked as already worn. */
  begin(rt: Runtime): void {
    this.calls = [["$worn", [this.calls]]];
    this.last.quests = rt.questsRevision;
    this.last.flashes = rt.questFlashes;
    this.last.tags = rt.textTags.length;
    this.last.trackables = rt.nativeTable("trackable").size;
    this.live = true;
  }

  /** Has the page, which has done every batch up to `done`, seen the script's last word on its
   *  camera or its selection? What it reports before that is where they were. */
  newer(hand: "camera" | "selection", done: number): boolean {
    return done >= this.moved[hand];
  }

  /** What `main()` gave the units, for a machine that has run it for itself (a joined player's). */
  worn(): ScreenCall[] {
    return this.calls.splice(0);
  }

  /** What there is for the page, or null. */
  take(rt: Runtime, ledgers: unknown, units: ReadonlyMap<number, unknown>): [batch: number, calls: ScreenCall[]] | null {
    const tell = <K extends keyof ScreenTables>(name: K, table: ScreenTables[K]): void => void this.calls.push([name, [table]]);
    const { last } = this;
    if (rt.textTags.length || last.tags) tell("$tags", rt.textTags.map((t) => ({ ...t })));
    last.tags = rt.textTags.length;
    if (rt.questsRevision !== last.quests || rt.questFlashes !== last.flashes) {
      last.quests = rt.questsRevision;
      last.flashes = rt.questFlashes;
      tell("$quests", { quests: structuredClone(rt.quests), revision: rt.questsRevision, flashes: rt.questFlashes });
    }
    const trackables = rt.nativeTable<number, number>("trackable");
    if (trackables.size !== last.trackables) {
      last.trackables = trackables.size;
      tell("$trackables", [...trackables]);
    }
    const text = JSON.stringify(ledgers);
    if (text !== last.ledgers) {
      last.ledgers = text;
      tell("$ledgers", ledgers);
    }
    if (this.batch % 20 === 0) {
      const gone = [...this.dressed].filter((id) => !units.has(id));
      for (const id of gone) this.dressed.delete(id);
      if (gone.length) tell("$gone", gone);
    }
    if (!this.calls.length) {
      if (this.batch % 20 === 0) this.batch++;
      return null;
    }
    const calls = this.calls;
    this.calls = [];
    return [this.batch++, calls];
  }
}

/** Seconds a clip waits for the unit it was given to, which the page may not have been shown yet. */
const CLIP_WAIT = 2;

/** One of the script's own tables has come: put it where this machine's copy of the script keeps its. */
export function setTable(at: Runtime, name: keyof ScreenTables, table: unknown): void {
  if (name === "$tags") at.textTags.splice(0, at.textTags.length, ...(table as ScreenTables["$tags"]));
  else if (name === "$quests") {
    const q = table as ScreenTables["$quests"];
    at.quests.splice(0, at.quests.length, ...q.quests);
    at.questsRevision = q.revision;
    at.questFlashes = q.flashes;
  } else if (name === "$trackables") {
    const mine = at.nativeTable<number, number>("trackable");
    mine.clear();
    for (const [handle, fx] of table as ScreenTables["$trackables"]) mine.set(handle, fx);
  } else if (name === "$reset") {
    const keep = new Set(table as ScreenTables["$reset"]);
    at.textTags.splice(0, at.textTags.length, ...at.textTags.filter((t) => keep.has(t.handleId)));
  } else if (name === "$untagged") {
    const gone = new Set(table as ScreenTables["$untagged"]);
    at.textTags.splice(0, at.textTags.length, ...at.textTags.filter((t) => !gone.has(t.handleId)));
  } else if (name === "$tagged") {
    for (const tag of table as ScreenTables["$tagged"]) {
      const i = at.textTags.findIndex((t) => t.handleId === tag.handleId);
      if (i >= 0) at.textTags[i] = tag;
      else at.textTags.push(tag);
    }
  } else if (name === "$questlog") {
    const { order, changed, flashes } = table as ScreenTables["$questlog"];
    const known = new Map([...at.quests, ...changed].map((q) => [q.handleId, q]));
    at.quests.splice(0, at.quests.length, ...order.flatMap((id) => known.get(id) ?? []));
    at.questsRevision++;
    at.questFlashes = flashes;
  }
}

/** How each kind of thing is taken away without a show. */
const AWAY: Record<Thing, keyof EngineHooks> = {
  effect: "removeEffect", weather: "removeWeatherEffect", splat: "destroyUbersplat", image: "destroyImage",
  bolt: "destroyLightning", destructible: "removeDestructable", fog: "destroyFogModifier",
};

/** THE PAGE: the same calls, made here. And a joined player's machine: the host's. */
export class ScreenPlayer {
  private readonly waiting: Array<[number, ScreenCall[]]> = [];
  /** The last batch done: what we report of the camera and the selection is as of it. */
  done = 0;
  private readonly ids = new Map<Thing, Map<number, number>>();
  /** What each unit was last given, by slot, and the record of it that was wearing it. */
  private readonly looks = new Map<number, { slots: Map<string, ScreenCall>; on: unknown }>();
  private clips: Array<{ call: ScreenCall; left: number }> = [];

  constructor(
    private readonly page: {
      hooks(): EngineHooks | undefined;
      units(): ReadonlyMap<number, unknown>;
      table<K extends keyof ScreenTables>(name: K, table: ScreenTables[K]): void;
      /** Do `body` with a destructible's body and tree numbered as the world has them. */
      linked(link: [number, number], body: () => unknown): unknown;
    },
  ) {}

  take(batch: number, calls: ScreenCall[]): void {
    this.waiting.push([batch, calls]);
  }

  /** What the page calls the thread's `id`. */
  idOf(thing: Thing, id: number): number {
    return this.ids.get(thing)?.get(id) ?? id;
  }

  /** Once a step, when the world the calls speak of has arrived. */
  play(dt: number): void {
    for (const [batch, calls] of this.waiting.splice(0)) {
      this.done = batch;
      for (const call of calls) {
        try {
          this.one(call);
        } catch (err) {
          console.warn(`[rules] ${call[0]}:`, err);
        }
      }
    }
    if (this.looks.size) this.redress();
    if (this.clips.length) this.lateClips(dt);
  }

  private one(call: ScreenCall): void {
    const [name, args, made, link] = call;
    if (name === "$worn") {
      for (const c of args[0] as ScreenCall[]) this.keep(c, this.page.units().get(c[1][0] as number));
      return;
    }
    if (name === "$gone") return (args[0] as number[]).forEach((id) => void this.looks.delete(id));
    if (name === "$trackables") {
      return this.page.table(name, (args[0] as Array<[number, number]>).map(([h, fx]) => [h, this.idOf("effect", fx)]));
    }
    if (name === "$reset") this.reset();
    if (name.startsWith("$")) return this.page.table(name as keyof ScreenTables, args[0] as never);
    const row = SCREEN_HOOKS[name as keyof EngineHooks];
    if (!row) return;
    if (row.look) return this.dress(call);
    const theirs = args[0] as number;
    if (row.of) args[0] = this.idOf(row.of, theirs);
    const id = link ? this.page.linked(link, () => this.call(name, args)) : this.call(name, args);
    if (row.makes) {
      let known = this.ids.get(row.makes);
      if (!known) this.ids.set(row.makes, (known = new Map()));
      known.set(made!, typeof id === "number" ? id : -1);
    }
    if (row.ends) this.ids.get(row.of!)?.delete(theirs);
  }

  private reset(): void {
    for (const [thing, mine] of this.ids) for (const id of mine.values()) if (id >= 0) this.call(AWAY[thing], [id]);
    this.ids.clear();
    this.clips = [];
  }

  private call(name: string, args: unknown[]): unknown {
    const hooks = this.page.hooks() as unknown as Record<string, Hook | undefined> | undefined;
    return hooks?.[name]?.(...args);
  }

  private keep(call: ScreenCall, on: unknown): string {
    const [name, args] = call;
    const key = SCREEN_HOOKS[name as keyof EngineHooks]!.look!(args);
    if (!key) return key;
    const id = args[0] as number;
    let mine = this.looks.get(id);
    if (!mine) this.looks.set(id, (mine = { slots: new Map(), on }));
    // Worn again later, a height is simply there: the climb to it is over.
    mine.slots.set(key, name === "setUnitFlyHeight" ? [name, [args[0], args[1], 0]] : call);
    return key;
  }

  private dress(call: ScreenCall): void {
    const id = call[1][0] as number;
    const unit = this.page.units().get(id);
    const known = this.looks.get(id);
    if (unit && known && known.on !== unit) this.wearAgain(known, unit); // what it had before goes on first
    const key = this.keep(call, unit);
    if (unit) this.call(call[0], call[1]);
    else if (!key) this.clips.push({ call, left: CLIP_WAIT });
  }

  /** A unit that has come into sight is a new record with a new body: put its look back on. */
  private redress(): void {
    const units = this.page.units();
    for (const [id, look] of this.looks) {
      const unit = units.get(id);
      if (unit !== look.on) this.wearAgain(look, unit);
    }
  }

  private wearAgain(look: { slots: Map<string, ScreenCall>; on: unknown }, unit: unknown): void {
    look.on = unit;
    if (unit) for (const [name, args] of look.slots.values()) this.call(name, args);
  }

  private lateClips(dt: number): void {
    const units = this.page.units();
    this.clips = this.clips.filter((c) => {
      if (units.has(c.call[1][0] as number)) return void this.call(c.call[0], c.call[1]);
      return (c.left -= dt) > 0;
    });
  }
}
