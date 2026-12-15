// The map script's PRESENTATION, from the worker that runs it to the page that draws
// (docs/sim-worker.md).
//
// In the worker the script's own pass is the player's (`GetLocalPlayer` is the page's player), so
// every engine hook it calls that puts something in front of the player — a camera move, a line
// of text, a sound, an effect, a cinematic — is run there (keeping the worker's books: an effect's
// id, a destructible's life) AND sent to the page, which runs the same hook on its own scene. The
// page holds each batch until it has drawn the world the batch was called in (`after`), so an
// effect on a unit made the same step finds the unit there.

/** The hooks a page runs again (render/mapViewer.ts `textHooks` and the tables it spreads). */
export const FORWARDED_HOOKS: ReadonlySet<string> = new Set([
  // the view in front of the player (localViewHooks)
  "selectUnit", "clearSelection", "applyCamera", "setCameraTargetUnit", "resetToGameCamera", "stopCamera",
  "cameraRotateMode", "setCameraNoise", "showInterface", "enableUserControl", "displayCineFilter",
  "setCinematicScene", "pingMinimap", "setSpacebarPoint", "unitAddIndicator", "setCameraBounds", "setCameraPosition",
  "changeMinimapTerrainTex",
  // text and the console
  "displayText", "clearText", "setAllyColorFilter", "enableMinimapFilterButtons", "enableUserUi", "hideOriginFrames",
  "setConsoleBackdropVisible", "enableSelection", "displayLoadDialog", "disableRestartMission", "setPlayerOnScoreScreen",
  "setReservedHeroButtons", "displayChatMessage", "doNotSaveReplay", "forceUiKey", "customCampaignButton",
  // sound and music
  "playSound", "stopSound", "moveSound", "setMapMusic", "clearMapMusic", "playMusic", "stopMusic", "resumeMusic",
  "playThematicMusic", "endThematicMusic", "setMusicVolume", "setVolumeGroup", "resetVolumeGroups",
  // a unit's look and clips (the model half; the world half is in the snapshot)
  "setUnitColor", "setPlayerColor", "setUnitScale", "setUnitVertexColor", "setUnitTimeScale",
  "setUnitAnimation", "setUnitAnimationByIndex", "setUnitAnimationWithRarity", "setUnitLookAt", "resetUnitLookAt",
  "setUnitBlendTime", "queueUnitAnimation", "addUnitAnimationProperties",
  "setUnitOwner", "setUnitFlyHeight", "setUnitField",
  // fog, weather, atmosphere
  "setTerrainFog", "resetTerrainFog", "enableOcclusion", "enableWorldFogBoundary",
  "addWeatherEffect", "enableWeatherEffect", "removeWeatherEffect", "setWaterBaseColor", "setSkyModel", "setTerrainType",
  // special effects, lightning, splats, images (ids minted alike on both ends, in the same order)
  "addSpecialEffect", "addSpecialEffectTarget", "destroyEffect", "removeEffect", "setSpecialEffectPosition",
  "setSpecialEffectOrientation", "setSpecialEffectScale", "setSpecialEffectColor", "setSpecialEffectAlpha",
  "setSpecialEffectTeamColor", "playSpecialEffect", "setSpecialEffectTimeScale", "setSpecialEffectTime", "specialEffectSubAnim",
  "addLightning", "moveLightning", "destroyLightning", "setLightningColor",
  "createUbersplat", "destroyUbersplat", "showUbersplat", "setUbersplatRenderAlways",
  "createImage", "destroyImage", "showImage", "setImageRenderAlways", "setImageColor", "setImageConstantHeight",
  "setImagePosition", "setImageType",
  // doodads and destructibles (the worker keeps their life and pathing; the page their bodies)
  "setDoodadAnimation", "setSingleDoodadAnimation",
  "createDestructable", "killDestructable", "restoreDestructable", "setDestructableLife", "setDestructableInvulnerable",
  "setDestructableAnimation", "removeDestructable", "showDestructable",
  // the match's end, its speed, its pause
  "endGame", "restartGame", "forceCampaignSelect", "changeLevel", "playerGameOver", "pauseGame",
  "setGameSpeed", "setGameDifficulty",
]);

export type HookCall = [name: string, args: unknown[]];

/** WORKER: wrap `hooks` so each forwarded entry also lands in `out`. `bodyOf` names the sim id
 *  the worker gave a new destructible's body, sent along as the call's last argument: the page
 *  takes it rather than minting its own, which would collide with the worker's units. */
export function forwardingHooks<T extends object>(hooks: T, out: HookCall[], bodyOf?: (destId: number) => number): T {
  const wrapped = { ...hooks } as Record<string, unknown>;
  for (const [name, fn] of Object.entries(hooks)) {
    if (typeof fn !== "function" || !FORWARDED_HOOKS.has(name)) continue;
    wrapped[name] = (...args: unknown[]) => {
      const call: HookCall = [name, args];
      out.push(call);
      const r = (fn as (...a: unknown[]) => unknown)(...args);
      if (name === "createDestructable" && bodyOf) call[1] = [...args.slice(0, 8), typeof r === "number" && r > 0 ? bodyOf(r) : -1];
      return r;
    };
  }
  return wrapped as T;
}
