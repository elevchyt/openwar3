import { BJ_FUNCTIONS_1304 } from "../jass/scriptShapeData";

// The Blizzard.j FUNCTIONS 1.30.4 defines and an older accepted build does not (src/jass/scriptShape.ts):
// the GUI's hashtable actions (1.24 — "Hashtable - Save Integer", "Load Unit Handle", 94 of them),
// "Player - Mouse Event" (1.29), and from 1.17a the terrain/image/ubersplat/floating-text helpers.
// A map saved since calls them by name; on such an install they did not exist.
//
// **These bodies are OURS**, written from what each GUI action is documented to do, in the terms of
// the natives this engine answers — mostly the GUI's argument order (value, key, parent, table)
// turned into the native's (table, parent, key, value). They load AFTER the install's Blizzard.j and
// only for a name it does not define, so a build that has one keeps its own.

/** The hashtable handle kinds the GUI saves and loads: [GUI name, JASS type]. */
const HANDLE_KINDS: readonly (readonly [string, string])[] = [
  ["Player", "player"], ["Widget", "widget"], ["Destructable", "destructable"], ["Item", "item"],
  ["Unit", "unit"], ["Ability", "ability"], ["Timer", "timer"], ["Trigger", "trigger"],
  ["TriggerCondition", "triggercondition"], ["TriggerAction", "triggeraction"], ["TriggerEvent", "event"],
  ["Force", "force"], ["Group", "group"], ["Location", "location"], ["Rect", "rect"],
  ["BooleanExpr", "boolexpr"], ["Sound", "sound"], ["Effect", "effect"], ["UnitPool", "unitpool"],
  ["ItemPool", "itempool"], ["Quest", "quest"], ["QuestItem", "questitem"],
  ["DefeatCondition", "defeatcondition"], ["TimerDialog", "timerdialog"], ["Leaderboard", "leaderboard"],
  ["Multiboard", "multiboard"], ["MultiboardItem", "multiboarditem"], ["Trackable", "trackable"],
  ["Dialog", "dialog"], ["Button", "button"], ["TextTag", "texttag"], ["Lightning", "lightning"],
  ["Image", "image"], ["Ubersplat", "ubersplat"], ["Region", "region"], ["FogState", "fogstate"],
  ["FogModifier", "fogmodifier"], ["Agent", "agent"], ["Hashtable", "hashtable"],
];

const fn = (name: string, takes: string, returns: string, body: string): [string, string] =>
  [name, `function ${name} takes ${takes} returns ${returns}\n${body}\nendfunction`];

function build(): Map<string, string> {
  const out = new Map<string, string>();
  const add = (e: [string, string]) => out.set(e[0], e[1]);
  const KEYS = "integer key, integer parent, hashtable ht";
  // Plain values: the GUI's "Save Integer" is the native with its arguments the other way round.
  for (const [gui, type, nat, ret] of [
    ["Real", "real", "Real", "nothing"], ["Integer", "integer", "Integer", "nothing"],
    ["Boolean", "boolean", "Boolean", "nothing"], ["String", "string", "Str", "boolean"],
  ] as const) {
    add(fn(`Save${gui}BJ`, `${type} v, ${KEYS}`, ret, `    ${ret === "nothing" ? "call" : "return"} Save${nat}(ht, parent, key, v)`));
  }
  add(fn("LoadRealBJ", KEYS, "real", "    return LoadReal(ht, parent, key)"));
  add(fn("LoadIntegerBJ", KEYS, "integer", "    return LoadInteger(ht, parent, key)"));
  add(fn("LoadBooleanBJ", KEYS, "boolean", "    return LoadBoolean(ht, parent, key)"));
  // An empty slot reads as "" rather than null to the GUI's string variables.
  add(fn("LoadStringBJ", KEYS, "string", "    local string s = LoadStr(ht, parent, key)\n    if s == null then\n        return \"\"\n    endif\n    return s"));
  for (const [gui, type] of HANDLE_KINDS) {
    add(fn(`Save${gui}HandleBJ`, `${type} v, ${KEYS}`, "boolean", `    return Save${gui}Handle(ht, parent, key, v)`));
    if (gui !== "Agent") add(fn(`Load${gui}HandleBJ`, KEYS, type, `    return Load${gui}Handle(ht, parent, key)`));
  }
  add(fn("InitHashtableBJ", "nothing", "hashtable", "    set bj_lastCreatedHashtable = InitHashtable()\n    return bj_lastCreatedHashtable"));
  add(fn("GetLastCreatedHashtableBJ", "nothing", "hashtable", "    return bj_lastCreatedHashtable"));
  add(fn("FlushParentHashtableBJ", "hashtable ht", "nothing", "    call FlushParentHashtable(ht)"));
  add(fn("FlushChildHashtableBJ", "integer parent, hashtable ht", "nothing", "    call FlushChildHashtable(ht, parent)"));
  // "Hashtable - Has Saved Value": the kind is one of the five bj_HASHTABLE_* numbers.
  add(fn("HaveSavedValue", "integer key, integer kind, integer parent, hashtable ht", "boolean", [
    "    if kind == bj_HASHTABLE_BOOLEAN then",
    "        return HaveSavedBoolean(ht, parent, key)",
    "    elseif kind == bj_HASHTABLE_INTEGER then",
    "        return HaveSavedInteger(ht, parent, key)",
    "    elseif kind == bj_HASHTABLE_REAL then",
    "        return HaveSavedReal(ht, parent, key)",
    "    elseif kind == bj_HASHTABLE_STRING then",
    "        return HaveSavedString(ht, parent, key)",
    "    elseif kind == bj_HASHTABLE_HANDLE then",
    "        return HaveSavedHandle(ht, parent, key)",
    "    endif",
    "    return false",
  ].join("\n")));
  add(fn("GetHandleIdBJ", "handle h", "integer", "    return GetHandleId(h)"));
  add(fn("StringHashBJ", "string s", "integer", "    return StringHash(s)"));
  // A fade over `seconds` as the per-tick rate the cinematic fade natives take; no time is instant.
  add(fn("GetFadeFromSecondsAsReal", "real seconds", "real", "    if seconds == 0 then\n        return 10000.00\n    endif\n    return 128.00 / seconds"));
  // "Player - Mouse Event": the kind is one of the three bj_MOUSEEVENTTYPE_* numbers.
  add(fn("TriggerRegisterPlayerMouseEventBJ", "trigger t, player p, integer kind", "event", [
    "    if kind == bj_MOUSEEVENTTYPE_DOWN then",
    "        return TriggerRegisterPlayerEvent(t, p, EVENT_PLAYER_MOUSE_DOWN)",
    "    elseif kind == bj_MOUSEEVENTTYPE_UP then",
    "        return TriggerRegisterPlayerEvent(t, p, EVENT_PLAYER_MOUSE_UP)",
    "    elseif kind == bj_MOUSEEVENTTYPE_MOVE then",
    "        return TriggerRegisterPlayerEvent(t, p, EVENT_PLAYER_MOUSE_MOVE)",
    "    endif",
    "    return null",
  ].join("\n")));
  // The point-taking GUI spellings of the terrain, image, ubersplat and floating-text natives.
  const XY = "GetLocationX(loc), GetLocationY(loc)";
  add(fn("GetTerrainTypeBJ", "location loc", "integer", `    return GetTerrainType(${XY})`));
  add(fn("GetTerrainVarianceBJ", "location loc", "integer", `    return GetTerrainVariance(${XY})`));
  add(fn("SetTerrainTypeBJ", "location loc, integer terrain, integer variation, integer area, integer shape", "nothing", `    call SetTerrainType(${XY}, terrain, variation, area, shape)`));
  add(fn("IsTerrainPathableBJ", "location loc, pathingtype t", "boolean", `    return IsTerrainPathable(${XY}, t)`));
  add(fn("SetTerrainPathableBJ", "location loc, pathingtype t, boolean on", "nothing", `    call SetTerrainPathable(${XY}, t, on)`));
  // An image is square, its origin at its own corner (0,0,0); colours are PERCENTS, alpha a transparency.
  add(fn("CreateImageBJ", "string file, real size, location loc, real z, integer kind", "image", `    set bj_lastCreatedImage = CreateImage(file, size, size, size, ${XY}, z, 0, 0, 0, kind)\n    return bj_lastCreatedImage`));
  add(fn("ShowImageBJ", "boolean on, image i", "nothing", "    call ShowImage(i, on)"));
  add(fn("SetImagePositionBJ", "image i, location loc, real z", "nothing", `    call SetImagePosition(i, ${XY}, z)`));
  add(fn("SetImageColorBJ", "image i, real r, real g, real b, real transparency", "nothing", "    call SetImageColor(i, PercentTo255(r), PercentTo255(g), PercentTo255(b), PercentTo255(100.0 - transparency))"));
  add(fn("GetLastCreatedImage", "nothing", "image", "    return bj_lastCreatedImage"));
  add(fn("CreateUbersplatBJ", "location loc, string name, real r, real g, real b, real transparency, boolean paused, boolean noBirth", "ubersplat", `    set bj_lastCreatedUbersplat = CreateUbersplat(${XY}, name, PercentTo255(r), PercentTo255(g), PercentTo255(b), PercentTo255(100.0 - transparency), paused, noBirth)\n    return bj_lastCreatedUbersplat`));
  add(fn("ShowUbersplatBJ", "boolean on, ubersplat s", "nothing", "    call ShowUbersplat(s, on)"));
  add(fn("GetLastCreatedUbersplat", "nothing", "ubersplat", "    return bj_lastCreatedUbersplat"));
  // A floating text's size is the GUI's font size, turned into a height by Blizzard.j's own TextTagSize2Height.
  add(fn("SetTextTagTextBJ", "texttag tt, string s, real size", "nothing", "    call SetTextTagText(tt, s, TextTagSize2Height(size))"));
  add(fn("SetTextTagPosBJ", "texttag tt, location loc, real z", "nothing", `    call SetTextTagPos(tt, ${XY}, z)`));
  add(fn("SetTextTagPosUnitBJ", "texttag tt, unit u, real z", "nothing", "    call SetTextTagPosUnit(tt, u, z)"));
  add(fn("SetTextTagSuspendedBJ", "texttag tt, boolean on", "nothing", "    call SetTextTagSuspended(tt, on)"));
  add(fn("SetTextTagPermanentBJ", "texttag tt, boolean on", "nothing", "    call SetTextTagPermanent(tt, on)"));
  add(fn("SetTextTagAgeBJ", "texttag tt, real age", "nothing", "    call SetTextTagAge(tt, age)"));
  add(fn("SetTextTagLifespanBJ", "texttag tt, real lifespan", "nothing", "    call SetTextTagLifespan(tt, lifespan)"));
  add(fn("SetTextTagFadepointBJ", "texttag tt, real fadepoint", "nothing", "    call SetTextTagFadepoint(tt, fadepoint)"));
  return out;
}

let bodies: Map<string, string> | null = null;
/** Every function of BJ_FUNCTIONS_1304 that `want` asks for, as JASS. */
export function legacyBjFunctions(want: (name: string) => boolean): string {
  bodies ??= build();
  return BJ_FUNCTIONS_1304.filter(want).map((n) => bodies!.get(n)).filter((b): b is string => !!b).join("\n\n");
}

/** Names BJ_FUNCTIONS_1304 lists that have no body here (the test keeps this empty). */
export function legacyBjMissing(): string[] {
  bodies ??= build();
  return BJ_FUNCTIONS_1304.filter((n) => !bodies!.has(n));
}
