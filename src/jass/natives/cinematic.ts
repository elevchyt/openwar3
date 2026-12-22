// Cinematic natives (7.24 — issue #33; see docs/triggers.md).
//
// The other half of a cinematic: the letterbox, the fade, and the talking head. The camera
// (natives/camera.ts) moves the shot; this file is everything the player SEES around it.
//
// **Do not register a `…BJ` name here.** `CinematicModeBJ` is a blizzard.j FUNCTION, not a
// native, and the interpreter resolves natives BEFORE user functions — so defining one would
// silently shadow Blizzard's own code and swallow the whole family. Implement the natives
// underneath and let the real BJ run. `CinematicModeExBJ` IS the specification, and it reads
// as a checklist of exactly those natives:
//
//     call ClearTextMessages()                 // 7.6
//     call ShowInterface(false, interfaceFadeTime)   ─┐ this file
//     call EnableUserControl(false)                   │
//     call EnableOcclusion(false)                    ─┘
//     call SetCineModeVolumeGroupsBJ()         // 7.20 — the 8 volume groups duck
//     call SetGameSpeed(bj_CINEMODE_GAMESPEED) ─┐
//     call SetMapFlag(MAP_LOCK_SPEED, true)     │ this file
//     call FogMaskEnable(false) / FogEnable(false)   // 7.22
//     call EnableWorldFogBoundary(false)        │
//     call EnableDawnDusk(false)               ─┘
//     call SetRandomSeed(0)                    // runtime.setRandomSeed — really re-seeds
//
// …and on the way out restores each one from the value it SAVED on the way in
// (bj_cineModePriorSpeed / PriorFogSetting / PriorMaskSetting / PriorDawnDusk). That is why
// the getters below — GetGameSpeed, IsFogEnabled, IsFogMaskEnabled, IsDawnDuskEnabled — have
// to answer honestly rather than return a stub: a lying getter doesn't break the cinematic,
// it breaks the GAME the cinematic hands back.
//
// The panel itself is the game's own — `UI\FrameDef\UI\CinematicPanel.fdf`, sitting right
// beside the LeaderBoard/MultiBoard/TimerDialog FDFs we already mount (src/ui/cinematicPanel.ts).

import type { CinematicScene, NativeCtx, Runtime } from "../runtime";
import { intToRawcode } from "../lexer";
import { asInt, asNum, asStr, jBool, jInt, JNULL, truthy, type JassValue } from "../values";

type NativeFn = (ctx: NativeCtx, args: JassValue[]) => JassValue;
const def = (rt: Runtime, name: string, fn: NativeFn): void => void rt.natives.set(name, fn);

export function registerCinematicNatives(rt: Runtime): void {
  // `SetCreepCampFilterState`'s state, per runtime — see the minimap-filter block below.
  let creepFilter = true;
  // --- cinematic mode: what CinematicModeExBJ actually switches ----------------------
  // ShowInterface(false, fade) is the letterbox: the console fades out and the black bars
  // slide in over `fadeDuration` seconds (bj_CINEMODE_INTERFACEFADE = 0.5).
  def(rt, "ShowInterface", (c, a) => (c.rt.hooks?.showInterface?.(truthy(a[0]), asNum(a[1])), JNULL));
  def(rt, "EnableUserControl", (c, a) => (c.rt.hooks?.enableUserControl?.(truthy(a[0])), JNULL));
  def(rt, "EnableDawnDusk", (c, a) => (c.rt.hooks?.setDawnDusk?.(truthy(a[0])), JNULL));
  def(rt, "IsDawnDuskEnabled", (c) => jBool(c.rt.hooks?.isDawnDuskEnabled?.() ?? true));
  def(rt, "SetGameSpeed", (c, a) => (c.rt.hooks?.setGameSpeed?.(c.rt.enumIndex(a[0])), JNULL));
  def(rt, "GetGameSpeed", (c) => c.rt.enumHandle("GameSpeed", c.rt.hooks?.getGameSpeed?.() ?? 2));
  // The campaign difficulty (issue #101). Not a cinematic native as such, but it belongs with
  // the pair above: it is the other engine-level "what did the player choose before the map
  // started" the script can read, and campaign chapters branch on it in earnest —
  // NightElfX01 gates three of its waves on `GetGameDifficulty() == MAP_DIFFICULTY_*`, and
  // blizzard.j's own `ReduceDifficultyBJ` (the defeat dialog's "Reduce Difficulty") steps it
  // down through SetGameDifficulty. MAP_DIFFICULTY_NORMAL (1) is the default, matching the
  // campaign screen's own.
  def(rt, "GetGameDifficulty", (c) => c.rt.enumHandle("GameDifficulty", c.rt.hooks?.getGameDifficulty?.() ?? 1));
  def(rt, "SetGameDifficulty", (c, a) => (c.rt.hooks?.setGameDifficulty?.(c.rt.enumIndex(a[0])), JNULL));
  // …and the CAMPAIGN SCREEN's own rung, which is a different question (Runtime.getDefaultDifficulty):
  // blizzard.j lowers the live one for a player who keeps losing and puts it back "up to the
  // default" on the way out of the chapter, so a concession must not become the default.
  // Left unimplemented it answered the typed default for a `gamedifficulty`, i.e. index 0 —
  // MAP_DIFFICULTY_EASY — so `SetGameDifficulty(GetDefaultDifficulty())`, which every Continue
  // and every Quit Mission runs, quietly dropped the whole campaign to Easy.
  def(rt, "GetDefaultDifficulty", (c) => c.rt.enumHandle("GameDifficulty", c.rt.hooks?.getDefaultDifficulty?.() ?? 1));
  def(rt, "SetRandomSeed", (c, a) => (c.rt.setRandomSeed(asInt(a[0])), JNULL));
  // EnableOcclusion is the occluder fade (`UI\MiscData.txt` [Occlusion]): a tree or a prop
  // standing between the camera and a unit goes half transparent. A cinematic drops it so a
  // framed shot keeps its scenery solid (render/occlusion.ts).
  def(rt, "EnableOcclusion", (c, a) => (c.rt.hooks?.enableOcclusion?.(truthy(a[0])), JNULL));
  // EnableWorldFogBoundary is the black wall at the map edge (issue #117) — real, and the
  // reason a cinematic may fly out over the unplayable area and still see ground.
  def(rt, "EnableWorldFogBoundary", (c, a) => (c.rt.hooks?.enableWorldFogBoundary?.(truthy(a[0])), JNULL));
  // ForceCinematicSubtitles(true) forces subtitles on even when the player has them off in
  // Options. In a MATCH that option is not read — the cinematic panel always shows its words —
  // so this is already true. (The campaign MOVIES read it: ui/moviePlayer.ts.)
  def(rt, "ForceCinematicSubtitles", () => JNULL);

  // --- the fade (the cinematic filter) -------------------------------------------------
  // The filter is configured across SEVEN natives and only COMMITTED by DisplayCineFilter —
  // so it is one live object the script mutates (rt.cineFilter), exactly like a `sound`
  // (7.20), not a push per setter. blizzard.j's CinematicFadeCommonBJ writes all of it first:
  //
  //     call SetCineFilterTexture(tex) / BlendMode / TexMapFlags / StartUV / EndUV
  //     call SetCineFilterStartColor(…, PercentTo255(100-startTrans))
  //     call SetCineFilterEndColor  (…, PercentTo255(100-endTrans))
  //     call SetCineFilterDuration(duration)
  //     call DisplayCineFilter(true)
  //
  // A fade OUT is therefore alpha 0 → 255 (startTrans 100 → endTrans 0) and a fade IN the
  // reverse: the "transparency" the GUI asks for is the INVERSE of the alpha we draw.
  const filter = (c: NativeCtx) => c.rt.cineFilter;
  def(rt, "SetCineFilterTexture", (c, a) => ((filter(c).texture = asStr(a[0])), JNULL));
  def(rt, "SetCineFilterBlendMode", (c, a) => ((filter(c).blendMode = c.rt.enumIndex(a[0])), JNULL));
  def(rt, "SetCineFilterDuration", (c, a) => ((filter(c).duration = asNum(a[0])), JNULL));
  def(rt, "SetCineFilterStartColor", (c, a) => {
    filter(c).start = { r: asInt(a[0]), g: asInt(a[1]), b: asInt(a[2]), a: asInt(a[3]) };
    return JNULL;
  });
  def(rt, "SetCineFilterEndColor", (c, a) => {
    filter(c).end = { r: asInt(a[0]), g: asInt(a[1]), b: asInt(a[2]), a: asInt(a[3]) };
    return JNULL;
  });
  // The UV rect and the texture-map flags matter only for a filter that SCROLLS its texture
  // (a campaign dream-sequence ripple). Every fade in the bundled corpus passes the whole
  // (0,0)–(1,1) rect and TEXMAP_FLAG_NONE, so we accept and ignore them rather than pretend.
  def(rt, "SetCineFilterStartUV", () => JNULL);
  def(rt, "SetCineFilterEndUV", () => JNULL);
  def(rt, "SetCineFilterTexMapFlags", () => JNULL);
  def(rt, "DisplayCineFilter", (c, a) => {
    const f = filter(c);
    f.displayed = truthy(a[0]);
    // A committed filter is a SNAPSHOT — the script is free to reconfigure the live one for
    // the next fade the moment this one is on screen (CinematicFadeBJ's fade-out-then-in does
    // exactly that, from a timer), and that must not rewrite the fade already running.
    c.rt.hooks?.displayCineFilter?.(
      f.displayed
        ? { texture: f.texture, blendMode: f.blendMode, start: { ...f.start }, end: { ...f.end }, duration: f.duration }
        : null,
    );
    return JNULL;
  });
  def(rt, "IsCineFilterDisplayed", (c) => jBool(filter(c).displayed));

  // --- the transmission (the cinematic scene) ------------------------------------------
  // SetCinematicScene(portraitUnitId, color, speakerTitle, text, sceneDuration, voiceoverDuration).
  // The unit id is a rawcode INTEGER of the unit TYPE — a transmission shows the speaker's
  // portrait model, not the speaker. 0 means "no portrait" (DoTransmissionBasicsXYBJ passes 0
  // when the speaking unit is null, and skips the minimap ping too).
  def(rt, "SetCinematicScene", (c, a) => {
    const typeId = asInt(a[0]);
    const scene: CinematicScene = {
      portraitUnitId: typeId === 0 ? "" : intToRawcode(typeId),
      playerColor: c.rt.enumIndex(a[1]),
      speaker: asStr(a[2]),
      text: asStr(a[3]),
      sceneDuration: asNum(a[4]),
      voiceoverDuration: asNum(a[5]),
    };
    c.rt.hooks?.setCinematicScene?.(scene);
    return JNULL;
  });
  def(rt, "EndCinematicScene", (c) => (c.rt.hooks?.setCinematicScene?.(null), JNULL));

  // --- minimap pings --------------------------------------------------------------------
  // The plain PingMinimap is WC3 yellow-white; PingMinimapEx carries a colour and the
  // "extraEffects" flag, which is the flashy (bouncing-arrow) ping. blizzard.j's
  // PingMinimapForForceEx converts its 0–100 percentages with PercentTo255 first, and
  // refuses a pure-red flashy ping (that colour is reserved for the "under attack" ping).
  //
  // A ping is a BROADCAST (Runtime.broadcast), exactly as a line of text is. Called bare it pings
  // every player's minimap, as it does on every machine of a real game; inside the
  // `GetLocalPlayer() == p` gate of blizzard.j's `PingMinimapLocForForce(Ex)` it is `p`'s alone —
  // the per-recipient pass of that gate names `p` as the audience. Founders of the North's
  // Location Obelisk pings the guilds of the item's kind for whoever bought it: before this a
  // host drew a ping meant for any other player on nobody's minimap at all.
  def(rt, "PingMinimap", (c, a) => {
    const ping = { x: asNum(a[0]), y: asNum(a[1]), duration: asNum(a[2]), r: 255, g: 255, b: 60, extraEffects: false };
    c.rt.broadcast((to) => c.rt.hooks?.pingMinimap?.(to, ping));
    return JNULL;
  });
  def(rt, "PingMinimapEx", (c, a) => {
    const ping = {
      x: asNum(a[0]),
      y: asNum(a[1]),
      duration: asNum(a[2]),
      r: asInt(a[3]),
      g: asInt(a[4]),
      b: asInt(a[5]),
      extraEffects: truthy(a[6]),
    };
    c.rt.broadcast((to) => c.rt.hooks?.pingMinimap?.(to, ping));
    return JNULL;
  });

  // --- the minimap's own filter buttons ---------------------------------------------------
  // Ally Color Mode: the button right of the minimap, Alt-A and these natives are three
  // handles on ONE number — `SetAllyColorFilterStateHint` in UI\TriggerStrings.txt spells it
  // out ("0 disables filtering, 1 … for the minimap, 2 … for the minimap and the game view"),
  // and game/allyColor.ts carries the rest. Campaign chapters really do set it: OrcX02_03
  // opens with `call SetAllyColorFilterState( 0 )`.
  def(rt, "GetAllyColorFilterState", (c) => jInt(c.rt.hooks?.allyColorFilter?.() ?? 0));
  def(rt, "SetAllyColorFilterState", (c, a) => (c.rt.hooks?.setAllyColorFilter?.(asInt(a[0])), JNULL));
  def(rt, "EnableMinimapFilterButtons", (c, a) => (c.rt.hooks?.enableMinimapFilterButtons?.(truthy(a[0]), truthy(a[1])), JNULL));
  // The creep-camp filter's own pair. We always draw the camp markers a viewpoint is entitled
  // to (minimapView.CreepCamps), so the state is remembered honestly and nothing reads it yet
  // — a lying getter is the one thing these must not be (see the header on the fog getters).
  def(rt, "GetCreepCampFilterState", () => jBool(creepFilter));
  def(rt, "SetCreepCampFilterState", (_c, a) => ((creepFilter = truthy(a[0])), JNULL));

  // PlayCinematic/PlayModelCinematic play a prerendered .avi / a full-screen model — the
  // campaign's between-mission movies. Nothing a melee or scenario map uses, and nothing we
  // render: explicit no-ops.
  def(rt, "PlayCinematic", () => JNULL);
  def(rt, "PlayModelCinematic", () => JNULL);
}
