// Dialogs + the game-over path (Phase 7.19 — issue #33; see docs/triggers.md).
//
// A JASS `dialog` is a modal message box with buttons, and it is the thing WC3's
// **victory/defeat screen actually is**. Blizzard never wrote a bespoke "Victory!"
// panel: MeleeVictoryDialogBJ (Scripts\Blizzard.j) builds a plain dialog —
//
//     call DialogSetMessage( d, GetLocalizedString( "GAMEOVER_VICTORY_MSG" ) )   // "Victory!"
//     call DialogAddButton( d, GetLocalizedString( "GAMEOVER_CONTINUE_GAME" ), … )
//     call TriggerRegisterDialogButtonEvent( t, DialogAddQuitButton( d, true, … ) )
//     call DialogDisplay( whichPlayer, d, true )
//     call StartSoundForPlayerBJ( whichPlayer, bj_victoryDialogSound )
//
// — so implementing `dialog` faithfully renders the real melee end screen (7.3 already
// flips bj_meleeVictoried/bj_meleeDefeated correctly; these natives are what was missing
// between the game state and the player's eyes). The engine draws them from the game's
// own `ScriptDialog` FDF frame (src/ui/gameDialog.ts).
//
// Two behaviours belong to the ENGINE, not to the script, and are easy to miss because
// blizzard.j says nothing about them:
//   • clicking ANY button closes the dialog;
//   • a DialogAddQuitButton button ends the game — MeleeVictoryDialogBJ registers a
//     trigger on it but adds no action, because the quitting is the native's own job.
// Both live in the UI layer (it owns the click), which then calls back into
// Interpreter.fireDialogClick to run whatever triggers the script did register.

import type { DialogButtonObj, DialogObj, JassPlayer, NativeCtx, Runtime, TriggerObj } from "../runtime";
import { asInt, asStr, jBool, jHandle, JNULL, truthy, type JassValue } from "../values";

type NativeFn = (ctx: NativeCtx, args: JassValue[]) => JassValue;
const def = (rt: Runtime, name: string, fn: NativeFn): void => void rt.natives.set(name, fn);
const dialog = (c: NativeCtx, v: JassValue): DialogObj | undefined => c.rt.data<DialogObj>(v);
const playerIndex = (c: NativeCtx, v: JassValue): number => c.rt.data<JassPlayer>(v)?.index ?? 0;

export function registerDialogNatives(rt: Runtime): void {
  // --- the dialog object ---------------------------------------------------------
  def(rt, "DialogCreate", (c) => {
    const d: DialogObj = { handleId: 0, message: "", buttons: [], visibleFor: new Set(), revision: 0 };
    d.handleId = c.rt.handles.alloc(d);
    c.rt.dialogs.push(d);
    return jHandle(d.handleId, "dialog");
  });
  def(rt, "DialogDestroy", (c, a) => {
    const d = dialog(c, a[0]);
    if (d) {
      const i = c.rt.dialogs.indexOf(d);
      if (i >= 0) c.rt.dialogs.splice(i, 1);
      for (const b of d.buttons) c.rt.handles.free(b.handleId);
      c.rt.handles.free(d.handleId);
    }
    return JNULL;
  });
  // DialogClear drops the buttons AND the message — it resets the dialog for reuse.
  def(rt, "DialogClear", (c, a) => {
    const d = dialog(c, a[0]);
    if (d) {
      for (const b of d.buttons) c.rt.handles.free(b.handleId);
      d.buttons = [];
      d.message = "";
      d.revision++;
    }
    return JNULL;
  });
  def(rt, "DialogSetMessage", (c, a) => {
    const d = dialog(c, a[0]);
    if (d) {
      d.message = asStr(a[1]);
      d.revision++;
    }
    return JNULL;
  });
  def(rt, "DialogAddButton", (c, a) => addButton(c, a[0], asStr(a[1]), asInt(a[2]), false, false));
  // DialogAddQuitButton(dialog, doScoreScreen, text, hotkey) — note the score-screen flag
  // sits BEFORE the text (unlike DialogAddButton). It is the button that leaves the match.
  def(rt, "DialogAddQuitButton", (c, a) => addButton(c, a[0], asStr(a[2]), asInt(a[3]), true, truthy(a[1])));
  // A show asked for while main() runs never reaches the screen; a hide still lands
  // (Runtime.mapInitializing — Hive "Facts Megathread" fact 13). The dialog itself is made.
  def(rt, "DialogDisplay", (c, a) => {
    const d = dialog(c, a[1]);
    if (d && !(c.rt.mapInitializing && truthy(a[2]))) {
      const p = playerIndex(c, a[0]);
      if (truthy(a[2])) d.visibleFor.add(p);
      else d.visibleFor.delete(p);
      d.revision++;
    }
    return JNULL;
  });

  // --- dialog events -------------------------------------------------------------
  // The button/dialog handle is the registration's param; the UI calls back with the
  // clicked button and Interpreter.fireDialogClick matches on it.
  def(rt, "TriggerRegisterDialogButtonEvent", (c, a) => {
    const t = c.rt.data<TriggerObj>(a[0]);
    if (t) c.rt.addTriggerReg({ kind: "dialogButton", trigId: t.handleId, params: [a[1]] });
    return JNULL;
  });
  def(rt, "TriggerRegisterDialogEvent", (c, a) => {
    const t = c.rt.data<TriggerObj>(a[0]);
    if (t) c.rt.addTriggerReg({ kind: "dialogEvent", trigId: t.handleId, params: [a[1]] });
    return JNULL;
  });
  def(rt, "GetClickedButton", (c) => c.rt.eventResponse("ClickedButton"));
  def(rt, "GetClickedDialog", (c) => c.rt.eventResponse("ClickedDialog"));

  // --- the game-over path --------------------------------------------------------
  // EndGame is what a quit button does. `doScoreScreen` asks for the post-game score
  // screen (UI\FrameDef\Glue\ScoreScreen.fdf, docs/score-screen.md), which the renderer
  // puts up on the way out of a finished game.
  def(rt, "EndGame", (c, a) => {
    c.rt.hooks?.endGame?.(truthy(a[0]));
    return JNULL;
  });
  def(rt, "PauseGame", (c, a) => {
    c.rt.hooks?.pauseGame?.(truthy(a[0]));
    return JNULL;
  });
  def(rt, "EnableUserUI", (c, a) => {
    c.rt.hooks?.enableUserUi?.(truthy(a[0]));
    return JNULL;
  });
  // EnableUserControl is REAL now (7.24, natives/cinematic.ts) — a cinematic takes the mouse
  // and keyboard away from the player, and hands them back when it ends.
  // AllowVictoryDefeat gates the whole end-game path on these two: the single-player cheats
  // `itvexesme` ("no victory") and `strengthandhonor` ("no defeat" — keep playing after a
  // loss), RtsController.cheat. A map may ask them itself: W3Champions' Legion TD spares a
  // player its "W3C ONLY" defeat when IsNoDefeatCheat is true.
  def(rt, "IsNoVictoryCheat", (c) => jBool(c.rt.hooks?.noVictoryCheat?.() ?? false));
  def(rt, "IsNoDefeatCheat", (c) => jBool(c.rt.hooks?.noDefeatCheat?.() ?? false));
  // RestartGame — the defeat dialog's Restart (and its Reduce Difficulty, which is the same
  // button with a lower difficulty set in front of it). See Runtime.restartGame.
  def(rt, "RestartGame", (c, a) => {
    c.rt.hooks?.restartGame?.(truthy(a[0]));
    return JNULL;
  });
  // ChangeLevel(mapName, doScoreScreen) — the campaign's own "play the next chapter". It is
  // what the victory dialog's Continue button reaches whenever the map called SetNextLevelBJ;
  // a melee map never does, and leaves through EndGame above instead (Runtime.changeLevel).
  def(rt, "ChangeLevel", (c, a) => {
    c.rt.hooks?.changeLevel?.(asStr(a[0]), truthy(a[1]));
    return JNULL;
  });

  // --- the campaign SCREEN, as a chapter leaves it ------------------------------------------
  //
  // A chapter's `NextLevelPrep` trigger tells the menu what the player has earned before the
  // victory is declared — Prologue02's is two lines:
  //
  //     call SetCampaignAvailableBJ( true, bj_CAMPAIGN_INDEX_H )
  //     call SetMissionAvailableBJ( true, bj_MISSION_INDEX_H00 )
  //
  // and `SetCampaignAvailableBJ` (Scripts\Blizzard.j) is four natives in a row:
  // `SetTutorialCleared`, `SetCampaignAvailable`, `SetCampaignMenuRace` and
  // `ForceCampaignSelectScreen`.
  //
  // WHAT is available is not ours to take from the script: a profile's campaigns and chapters
  // open by PROGRESS (data/campaignProgress.ts — the chapter just won opens the next, the last
  // one of a campaign opens the next campaign), which is the same answer for every stock
  // chapter and cannot be put out of step by a map calling these with something else. So the
  // four "available" natives are accepted and change nothing.
  //
  // `ForceCampaignSelectScreen` is the one that is NOT derivable: it says where the player
  // LANDS. Without it a chapter returns to its own campaign's chapter list; with it, to the
  // list of CAMPAIGNS — which is how finishing the Prologue shows you The Scourge of
  // Lordaeron instead of dropping you back among two chapters you have already played.
  for (const name of ["SetMissionAvailable", "SetCampaignAvailable", "SetOpCinematicAvailable", "SetEdCinematicAvailable", "SetTutorialCleared", "SetCampaignMenuRace", "SetCampaignMenuRaceEx"]) {
    def(rt, name, () => JNULL);
  }
  def(rt, "ForceCampaignSelectScreen", (c) => {
    c.rt.hooks?.forceCampaignSelect?.();
    return JNULL;
  });

  // The victory/defeat STING (bj_victoryDialogSound = CreateSoundFromLabel("QuestCompleted",
  // …) — blizzard.j InitBlizzardGlobals) is a plain `sound` handle like any other: 7.19 wired
  // a UISounds-label-only version of it here, and 7.20 generalised that into the whole sound
  // family (natives/sound.ts). Nothing sound-related lives in this file any more.
}

/** Attach a button to a dialog and hand back its `button` handle. Shared by
 *  DialogAddButton and DialogAddQuitButton — a quit button differs only in what the
 *  ENGINE does when it is clicked (EndGame), not in how it is built. */
function addButton(
  c: NativeCtx,
  dv: JassValue,
  text: string,
  hotkey: number,
  quit: boolean,
  doScoreScreen: boolean,
): JassValue {
  const d = c.rt.data<DialogObj>(dv);
  if (!d) return JNULL;
  const b: DialogButtonObj = { handleId: 0, dialogId: d.handleId, text, hotkey, quit, doScoreScreen };
  b.handleId = c.rt.handles.alloc(b);
  d.buttons.push(b);
  d.revision++;
  return jHandle(b.handleId, "button");
}
