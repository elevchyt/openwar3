// Which maps may have their rules on a thread of their own (docs/rules-thread.md).
//
// The thread has no screen, so what a SCRIPT puts on one has to be carried to the page, and what the
// player does to the script has to be carried back. Everything the melee library does is (its
// dialogs, lines, timers, pings). A cinematic, a sound, a trackable or a key a map asks for is not
// yet, so a map whose triggers go beyond those of a plain melee map keeps its rules on the page.

/** The events a plain melee map listens to: the World Editor's own item drops. */
const DROPS = /^TriggerRegister(?:MapInitializationEvent|DeathEvent|UnitEvent)$/;
/** …and what a script can do with no event at all. (A sound only DECLARED, as the editor writes one
 *  the map has imported, is never heard.) */
const REACHES_OUT = /\b(?:TimerStart|DialogCreate|DialogDisplay|PlaySound\w*|StartSound\w*|Transmission\w*|Cinematic\w*|CinematicMode\w*|CreateTrackable|Blz(?!CreateUnitWithSkin\b)\w+|StoreUnit|SaveGame\w*|CreateLeaderboard\w*|CreateMultiboard\w*|StartMeleeAI|StartCampaignAI)\s*\(/;

/** Is `jass`, a map's own war3map.j, nothing more than a melee map's? */
export function plainMeleeScript(jass: string): boolean {
  const code = jass.replace(/\/\/[^\r\n]*/g, "");
  for (const [, name] of code.matchAll(/\b(TriggerRegister\w+)\s*\(/g)) if (!DROPS.test(name)) return false;
  for (const [, event] of code.matchAll(/\b(EVENT_\w+)\b/g)) if (event !== "EVENT_UNIT_DEATH" && event !== "EVENT_UNIT_CHANGE_OWNER") return false;
  return !REACHES_OUT.test(code);
}
