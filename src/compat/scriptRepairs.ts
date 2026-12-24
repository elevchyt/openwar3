// REPAIRS to a map's own script — for a bug the map really has, in the original client too.
//
// This is not where an engine difference is papered over: if the real game would have done
// something else, fix the engine. What lands here is a map whose own trigger is wrong, whose
// author is not coming back to it, and where the developer asked for it to play right.
// Every repair is keyed on the exact lines it changes and is all or nothing: a script that lacks
// any of them, or has one twice (a later version that rewrote the trigger), is left untouched.

/** One line of the script, whichever of the three line ends the map's saver wrote. */
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * TEST OF BALANCE — "Unlearn X" took a different ability (v1.24, reported 2026-12-24).
 *
 * An ability day (waves 2, 4, 8, 12, 16, 20) deals its reward buttons from `Learn_Ability` alone,
 * and for a hero with all seven abilities each of those is an Unlearn of a random slot. The slot
 * is kept in ONE variable per player, `udg_RetrainNr[udg_X]`, which every button overwrites: with
 * Rain of Fire, Stampede, Healing Ward and Volcano on offer, all four took Volcano, the last one
 * dealt. `-swap` tries to keep that variable right too, but indexes it by whatever `udg_X` was
 * left at, so a swap with the dialog open could move the wrong player's.
 *
 * So each button remembers the ABILITY it named (the +1 makes 0 "not an Unlearn"), and a click
 * finds the slot that ability is in NOW: `-swap` gives it another hotkey's twin, whose name
 * differs in its last letter alone ("Stampede W" / "Stampede Q").
 */
function repairUnlearnReward(src: string): string {
  if (src.includes("ow3_UnlearnSlot")) return src; // already repaired
  const EOL = "(\\r\\n|\\r|\\n)";
  const once = (text: string, body: string): RegExpExecArray | null => {
    const all = [...text.matchAll(new RegExp(body, "g"))];
    return all.length === 1 ? (all[0] as RegExpExecArray) : null;
  };
  const head = once(src, `(?<=^|[\\r\\n])function Trig_Learn_Ability_Actions takes nothing returns nothing[ \\t]*${EOL}`);
  if (!head) return src;
  const start = head.index;
  const tail = src.slice(start).search(/[\r\n]endfunction/);
  if (tail < 0) return src;
  let fn = src.slice(start, start + tail);
  const nl = head[1];

  // The offer: the Unlearn button, and the line that files it under its number.
  const button = "[ \\t]*set udg_reward_dialog_button\\[udg_r_temp_num\\]=GetLastCreatedButtonBJ\\(\\)[ \\t]*";
  const offer = once(fn, `[^\\r\\n]*"\\|cf0ff4f06Unlearn "[^\\r\\n]*(?:\\r\\n|\\r|\\n)+${button}`);
  // A Learn button under the same number must not inherit the last round's Unlearn.
  const learn = once(fn, `[^\\r\\n]*"\\|cffffff00Learn "[^\\r\\n]*(?:\\r\\n|\\r|\\n)+${button}`);
  // The click: which of the two it was is asked of the same variable (`== -1` is a Learn).
  const click = once(fn, `[ \\t]*${esc("if ( Trig_Learn_Ability_Func003Func002C() ) then")}`);
  const slot = "LoadIntegerBJ(udg_RetrainNr[udg_X], udg_X, udg_maxabilities)";
  if (!offer || !learn || !click || !fn.includes(`set udg_temp_Ability=udg_Hotkey_Abilities[${slot}]`)) return src;

  const edits: Array<[at: number, text: string]> = [
    [offer.index + offer[0].length, `${nl}set ow3_unlearn[udg_r_temp_num]=${slot} + 1`],
    [learn.index + learn[0].length, `${nl}set ow3_unlearn[udg_r_temp_num]=0`],
    [click.index, `set udg_RetrainNr[udg_X]=ow3_UnlearnSlot(ow3_unlearn[udg_reward_chosenbutton_num], udg_X)${nl}`],
  ];
  for (const [at, text] of edits.sort((a, b) => b[0] - a[0])) fn = fn.slice(0, at) + text + fn.slice(at);

  const helper = [
    "globals",
    "integer array ow3_unlearn",
    "endglobals",
    "function ow3_AbilityBase takes integer index returns string",
    "local string s=GetAbilityName(udg_Hotkey_Abilities[index])",
    "return SubString(s, 0, StringLength(s) - 2)",
    "endfunction",
    "function ow3_UnlearnSlot takes integer named, integer who returns integer",
    "local integer i=0",
    "if named == 0 then",
    "return -1",
    "endif",
    "loop",
    "exitwhen i > 6",
    "if ow3_AbilityBase(LoadIntegerBJ(i, who, udg_maxabilities)) == ow3_AbilityBase(named - 1) then",
    // An emptied slot keeps its old index; its name is what the map clears.
    'if StringLength(LoadStringBJ(i, who, udg_Hotkey_Htable)) > 0 then',
    "return i",
    "endif",
    "endif",
    "set i=i + 1",
    "endloop",
    "return -1",
    "endfunction",
    "",
  ].join(nl);
  console.info("[compat] Test of Balance: each Unlearn reward now unlearns the ability it names");
  return src.slice(0, start) + helper + fn + src.slice(start + tail);
}

/** The map's JASS with the bugs we know it has put right — the same string when it has none. */
export function repairMapScript(src: string): string {
  return repairUnlearnReward(src);
}
