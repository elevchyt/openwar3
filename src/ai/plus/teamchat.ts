import type { PlayableRace } from "../../data/races";

// Computer+ — talking to its ALLIES, and hearing them (team games: 2v2, 3v3, 4v4, FFA teams).
//
// plus/chatter.ts is the manners file: glhf at the start, gg at the end, both said to everyone
// because that is who they are for. This is the other half — the running commentary a team game
// actually consists of, said on the ALLIES channel and only ever when there is somebody on it
// (`hasChatAllies`'s question, asked of the alliance matrix rather than of team numbers: a
// one-way passive grant is not an ally, see src/game/chat.ts).
//
// Four things happen here, and all four go through the ORDINARY chat path — `PlusHost.say` →
// `RtsController.onChatSaid` → `MapViewerScene.deliverChat` — so a computer's "omw" is routed,
// tagged `[Allies]`, coloured, logged and relayed to LAN clients exactly like a typed one, and a
// map with a chat trigger on it sees it the same way. There is no second channel, and there is
// no back door: what a computer hears is what `chatRecipients` decided it hears, so it cannot
// read a message that was not addressed to it any more than it can see through the fog.
//
//  1. **It states its OPENING**, once, near the top of the game — "i'm going footmen". What it
//     is about to TRAIN, which at fourteen seconds is tier 1 and nothing else whatever the
//     strategy it rolled at seat time (plus/races.ts) means to end up with.
//  2. **It states the build it is switching to**, from tier 2 on (`STRATEGY_TIER`). Not a
//     strategy SWITCH — Computer+ plays the one build it rolled for the whole match — but the
//     thing a player actually announces: what the top of its production mix has just become,
//     and whether the enemy's composition is why (plus/counter.ts). "switching to knights",
//     "going hippogryphs to counter their air units".
//
//     Those two together are ONE statement made twice, and the split is the whole of the
//     developer's report. Announcing the strategy's END STATE in (1) told an ally "i'm going
//     tauren" from a computer that then spent four minutes making Grunts, and the next thing it
//     ever said was "switching to grunts" — a switch to the opening, in every single match. The
//     opening is what it is opening with, and a build is committed to when the hall finishes
//     upgrading, which is where a player commits to one too.
//  3. **It asks for help** when more than one opponent is in its towns at once, or when ONE of
//     them is overrunning it — see `OVERRUN_EDGE`.
//  4. **It answers a call for help** — its ally's or another computer's, since both arrive by
//     the same route. It comes on foot, or by Scroll of Town Portal when the walk is too long to
//     matter, and it says so if it cannot come at all.
//  5. **It says who it is about to hit** — "im going to hit the undead" — when the wave sets off
//     at a PLAYER, naming them by their RACE (`playerNames`), which is how a person says it: a
//     teammate reads "the undead" without looking anything up, while "purple" is a swatch they
//     have to find on the minimap first. Two opponents of the SAME race are told apart by where
//     they sit — "the undead at the top" — and only then, because a position nobody needs is
//     noise. A seat whose race is not known, or one of four the map cannot separate, falls back
//     to the colour (`COLOUR_NAMES`), which is the name every player has.
//  6. **It answers that** with "im coming with you", and then actually comes: the promise is
//     kept by committing its own wave to the same player. An ally that is not interested says
//     NOTHING, which is the ordinary answer to an attack call and keeps the channel readable.
//
// What is NOT here: SCOUTING INTELLIGENCE, which is the other half of playing as a team and is
// not chat at all — a sighting one Computer+ player makes is written into every allied Computer+
// player's `EnemyMemory` as it is made, so the team scouts once. It lives at the sighting
// instead, in `ComputerPlusAi.scoutEnemy` / `teammates`.
//
// The vocabulary is ladder shorthand and the speaker is anonymous, which is issue #124's rule
// for chatter.ts restated: no personalities, no names, no jokes. Every line is lowercase for the
// same reason the greetings are — that is how this is typed in a real game.

/**
 * A line of chat as this file reads it: lowercased, every non-letter turned into a space, and
 * a space on each end.
 *
 * One function rather than three copies of the expression, because every reader here depends on
 * it meaning exactly the same thing: matching is on WORDS (` word `), which is what lets "HELP!!"
 * and "help-me" be one message and what keeps "helpful" out of the reading. The pad is why the
 * first and last word of a line match like any other.
 */
function fold(text: string): string {
  return ` ${text.toLowerCase().replace(/[^a-z]+/g, " ").trim()} `;
}

/**
 * What a heard line is asking for.
 *
 * Three of them move an army — `help` (come to my base), `attack` (I am hitting that player,
 * come with me if you like) and `rally` (LET'S attack — a request for company, with or without a
 * player named). The other three are recognised so a computer does not read another computer's
 * ANSWER as a fresh request and answer the answer: `coming` and `joining` are the two answers,
 * `busy` is the decline.
 *
 * `attack` and `rally` are two readings of one wish on purpose, and the difference is whether an
 * answer is OWED. "im going to hit the undead" is an announcement: an ally that is not interested
 * says nothing, which is how a team game reads (see `JOIN_LINES`). "attack!" / "lets hit them" is
 * a QUESTION put to the team, and silence is not an answer to a question — so a rally is always
 * answered, yes or no, and the no says why (`RALLY_BUSY_LINES`).
 */
export type AllyCall = "help" | "coming" | "busy" | "attack" | "rally" | "joining" | "follow" | "unfollow";

/**
 * What an ally just said, or null for anything this AI has no reading of.
 *
 * Caps-agnostic and punctuation-agnostic by construction: the text is folded to lowercase and
 * every non-letter becomes a space before anything is matched, so "HELP!!", "Help me.",
 * "help   me" and "help-me" are one message. Matching is on WORDS (`\b`), which is what keeps
 * "helped", "helping" and "helpful" out of it without a list of exceptions.
 *
 * Ordering matters, and every step of it is a line this file itself says being kept out of the
 * reading below it. The ANSWERS come first — `joining` before `coming`, because "im coming with
 * you" contains "coming"; then the DECLINES, because every one of them contains the word a
 * request is recognised by ("i can't help right now" is not a request for help); then the attack
 * announcement, which is additionally gated on a colour; and only then `help`. A computer that
 * read its own vocabulary as a call would answer itself for the rest of the match.
 */
export function readAllyCall(text: string): AllyCall | null {
  const said = fold(text);
  if (!said.trim()) return null;
  if (JOINING.some((re) => re.test(said))) return "joining";
  if (COMING.some((re) => re.test(said))) return "coming";
  // "stop following me" / "dont follow" — before the declines, which would otherwise not read
  // it at all, and before FOLLOW, whose word it carries.
  if (UNFOLLOW.some((re) => re.test(said))) return "unfollow";
  if (BUSY.some((re) => re.test(said))) return "busy";
  // "follow me", "come", "folow" — the speaker wants the army WITH THEM, wherever they walk it.
  // Above the rally and help readings, because "come with me" and "follow me, lets attack" are
  // still a request to walk beside this player before they are anything else.
  if (FOLLOW.some((re) => re.test(said))) return "follow";
  // BEING attacked is not attacking. "im under attack", "they are hitting my base" and "the orc is
  // rushing me" all carry the word both attack readings are recognised by, and every one of them
  // is a call for HELP — so neither attack reading may have them, and they fall through to `HELP`.
  const victim = VICTIM.some((re) => re.test(said));
  // A REQUEST for company — "attack", "lets hit them", "push mid", "lets attack the undead". Named
  // or not: an unnamed rally is aimed by the listener (`ComputerPlusAi.rallyFoe`).
  if (!victim && RALLY.some((re) => re.test(said))) return "rally";
  // …and the ATTACK announcement, which is the one reading that also has to NAME SOMEBODY (see
  // `ATTACK` for why that is a condition rather than a detail). Either name will do: a race
  // ("the undead") is what these computers say now, a colour ("blue") is what a person still
  // types and what a seat of unknown race is called.
  if (!victim && (namedRace(said) !== null || namedColour(said) >= 0) && ATTACK.some((re) => re.test(said))) return "attack";
  if (HELP.some((re) => re.test(said))) return "help";
  // Only the victim phrases that are unmistakably about US are a call in their own right. The
  // looser ones ("they are pushing") only keep a line out of the attack readings — "kill me" is
  // not a request to march an army anywhere.
  if (VICTIM_HELP.some((re) => re.test(said))) return "help";
  return null;
}

/**
 * "I am coming WITH you" — the answer to an attack announcement rather than to a call for help,
 * and tested before `COMING` for exactly that reason: every line in `JOIN_LINES` contains the
 * word "coming", so without this a computer that said "im coming with you" would be heard by the
 * third teammate as somebody answering a call for help that nobody made.
 *
 * The anchored patterns are the short agreements `RALLY_ACCEPT_LINES` says. Anchored because the
 * words are everywhere else: "im in" is an agreement, "im in trouble" is a call for help.
 */
const JOINING: readonly RegExp[] = [
  /\b(coming|come|going|go|rolling|roll) with (you|u|ya)\b/,
  /\b(ill|i ll|i will|im|i m) (join|joining|coming|going) (you|with you|in with you)\b/,
  /\bcount me in\b/,
  /\bright behind (you|u|ya)\b/,
  /^ (?:[a-z]+ ){0,2}(im|i m) in $/,
  /^ (?:[a-z]+ ){0,2}on it $/,
];

/** The word "follow" as it is typed in a hurry — the typos (`folow`, `follw`, `fallow`, `flw`…)
 *  are the developer's own list's spirit: a person who means "follow" has said it. Never
 *  `following`/`followed` (the WORD match), which is how an answer ("ok, following you") stays
 *  out of the reading. */
const FOLLOW_WORD = "(follow|folow|follw|foll|fallow|fllow|follwo|foloow|folllow|flw|flollow|follo)";

/**
 * "Follow me." A person asking for the army to come WITH them — their hero, wherever they walk
 * it — rather than to their base (`help`) or at a player (`rally`). Three shapes:
 *
 *  · the word itself, with or without "me"/"us"/"my army" — "follow me", "folow", "FOLLOW!",
 *    "guys follow me", "pls follow";
 *  · COME on its own — "come", "come on", "come pls", "c mon" — a whole line that is just the
 *    summons. A longer line with "come" in it is already somebody else's: "come here" and "come
 *    to me" are calls for HELP (`HELP`), "coming" is an answer (`COMING`);
 *  · WITH ME — "come with me", "go with me", "stay with me", "stick with me".
 */
const FOLLOW: readonly RegExp[] = [
  new RegExp(`\\b${FOLLOW_WORD}\\b`),
  /^ (?:(?:ok|okay|guys|team|all|now|pls|plz|please|and) ){0,2}(come|cmon|c mon|comon|kom|commme|comee|come on)(?: (?:on|guys|team|all|now|pls|plz|please|quick|fast))? $/,
  /\b(come|go|stay|stick|walk|move) with (me|us)\b/,
];

/** "Stop following me" — the follow called off. */
const UNFOLLOW: readonly RegExp[] = [
  new RegExp(`\\b(stop|dont|don t|do not|quit|no more) (following|${FOLLOW_WORD.slice(1, -1)})\\b`),
  /\b(stop|dont|don t|do not) (follow|following|come)\b/,
];

/** The verbs a rally is made of. `go in`, `all in` and `gank` are how it is typed as often as
 *  `attack` is. */
const RALLY_VERB = "(attack|atk|hit|push|rush|siege|raid|gank|kill|fight|engage|charge|go in|all in)";

/**
 * "LET'S attack." A request for company, as a person types it into a team game.
 *
 * Four shapes, and every one of them is a request rather than a report:
 *
 *  · the IMPERATIVE — the line opens with the verb, after at most a couple of filler words
 *    ("attack", "ok attack now", "guys push mid", "hit the undead"). A report opens with a
 *    subject instead ("im attacking", "attacking blue" — `attacking` is not the word `attack`);
 *  · LET'S — "lets attack", "let's all push", "lets go hit them", and "lets go" said on its own;
 *  · the INVITATION — "attack with me", "come push with me", "join me", "who's with me";
 *  · the TEAM — "we attack now", "time to push", "we should hit them".
 *
 * Nothing a computer says as an ANNOUNCEMENT (`attackLine`) has any of these shapes, and
 * `tools/tests/ai-plus-teamchat-test.cjs` pins that: an announcement read as a rally would make every
 * teammate answer every computer's attack with a yes or a no.
 */
const RALLY: readonly RegExp[] = [
  new RegExp(`^ (?:(?:ok|okay|guys|team|all|everyone|now|go|gogo|come on|pls|plz|please|and) ){0,3}${RALLY_VERB}\\b`),
  new RegExp(`\\b(lets|let s|let us)\\b(?: (?:all|go|now|just|together|and)){0,2} ${RALLY_VERB}\\b`),
  /^ (?:ok |okay |guys |come on )?(lets|let s) go(?: (?:guys|team|all|now|in))? $/,
  /^ (?:gogo|go go|go go go|all in) $/,
  new RegExp(`\\b${RALLY_VERB} with me\\b`),
  /\b(join me|who s with me|whos with me|who is with me)\b/,
  new RegExp(`\\b(we|we should|we must|time to|go|come|come and)\\b ${RALLY_VERB}\\b`),
];

/**
 * BEING the one attacked, in the forms that carry an attack verb — see `readAllyCall`.
 *
 * Tested ahead of both attack readings, so "they're hitting my base" and "the orc is rushing me"
 * are calls for help rather than an invitation to go and hit the orc.
 */
const VICTIM: readonly RegExp[] = [
  /\bunder (attack|siege|fire)\b/,
  /\b(attack|attacking|attacked|hit|hitting|push|pushing|rush|rushing|raid|raiding|kill|killing) (me|us|my|our)\b/,
  /\b(being|getting|got|been) (attacked|hit|pushed|rushed|raided|killed)\b/,
  /\b(they|they re|theyre|he|she|he s|she s|it s|enemy|enemies|someone|somebody) (is |are )?(attacking|hitting|pushing|rushing|raiding|killing)\b/,
];

/** …and the victim phrases that are a call for help by themselves (see `readAllyCall`). */
const VICTIM_HELP: readonly RegExp[] = [
  /\bunder (attack|siege)\b/,
  /\b(attacking|hitting|pushing|rushing|raiding) (me|us|my base|our base|my town|my main)\b/,
  /\b(being|getting) (attacked|rushed|raided)\b/,
];

/**
 * "I am hitting that player."
 *
 * Gated on a PLAYER being named as well, in `readAllyCall`, and that gate is what keeps this
 * clause from eating the file's own calls for help: "i'm under attack from multiple sides, need
 * help" is one of `HELP_CALLS` and contains the word this is recognised by. A request for help
 * names nobody; an announcement always does, because naming who is the whole point of it.
 */
const ATTACK: readonly RegExp[] = [
  /\b(attack|attacking|hit|hitting|kill|killing|push|pushing|going in|rush|rushing)\b/,
];

/**
 * "I am on my way" in the forms a player types it. Tested BEFORE the request patterns — see
 * `readAllyCall` — which is also why "coming to help" lands here rather than as a call.
 *
 * `i m` sits beside `im` in every pattern in this file for the same reason `can t` does: the
 * fold turned the apostrophe into a space, so "I'm" and "im" arrive here differently.
 */
const COMING: readonly RegExp[] = [
  /\bomw\b/, /\bon my way\b/, /\bcoming\b/, /\b(im|i m) there\b/, /\btping\b/, /\btp ing\b/,
];

/** "I can't." Negations first, for the reason in `readAllyCall`: they all contain "help" or
 *  "come". `can t` is "can't" after the fold — see COMING. */
const BUSY: readonly RegExp[] = [
  /\b(cant|can t|cannot|wont|won t|dont|don t|not)\b[a-z ]{0,20}\b(come|coming|help|there)\b/,
  /\bno\b[a-z ]{0,6}\bhelp\b/,
  /\bbusy\b/,
  // …and the declines of a RALLY (`RALLY_BUSY_LINES`), which have to read as declines for the
  // same loop reason: "can't join, my base is under attack" must not be heard as a call for help
  // by the third computer. The negation sits RIGHT BEFORE the verb here, so "i can't hold, i'm
  // under attack" is still the call for help it is.
  /\b(cant|can t|cannot|wont|won t|dont|don t)\b (join|attack|push|hit|go)\b/,
  /\bnot (now|yet|ready)\b/,
  /\btoo (early|soon)\b/,
  /\b(wait a|give me a)\b/,
];

/**
 * "Help."
 *
 * The whole point is that it is caps- and punctuation-agnostic and forgiving of how people
 * actually type under pressure — `help`, `HELP!!`, `help me`, `plz help`, `need help`, `halp`,
 * and the two calls that never use the word at all ("come here", "need backup"). It is
 * deliberately a short list: this is a computer reading chat, not a chat bot, and a wrong
 * positive marches an army across the map.
 */
const HELP: readonly RegExp[] = [
  /\b(help|halp|hlp|sos|hlep)\b/,
  /\bneed\b[a-z ]{0,10}\b(backup|assist|army|units|help)\b/,
  /\bcome\b[a-z ]{0,6}\b(here|to me|quick|now)\b/,
  /\b(im|i m|i am|am)\b[a-z ]{0,12}\b(dying|dead|losing|overrun)\b/,
];

// --- what it says ----------------------------------------------------------------------------

/** Asking. Said on the allies channel when more than one opponent is standing in our towns. */
export const HELP_CALLS = [
  "help me, i'm getting attacked by a lot",
  "need help at my base",
  "i'm under attack from multiple sides, need help",
] as const;

/** Answering, on foot. */
export const COMING_LINES = ["omw", "on my way", "coming"] as const;

/** Saying yes to "follow me". None of them is a FOLLOW or a call in this file's own reading
 *  (`following` is not the word `follow`; `tools/tests/ai-plus-teamchat-test.cjs` pins it), so the
 *  third teammate hears an answer and nothing to do. */
export const FOLLOW_LINES = ["ok, following you", "following", "ok, with you"] as const;

/** …and calling it off when told to. */
export const UNFOLLOW_LINES = ["ok", "ok, going back"] as const;

/** How long one "follow me" binds, in seconds — OURS, as every number here is: long enough to
 *  walk a hero across a map and into a fight, short enough that a person who forgot they asked
 *  gets their teammate's army back. Saying it again renews it. */
export const FOLLOW_TIMEOUT = 120;

/** …and answering by scroll, which is worth saying out loud: an ally who knows the reinforcement
 *  arrives in five seconds rather than in twenty plays the fight differently. */
export const PORTAL_LINES = ["coming, tping to you", "hold on, i'm tping in", "omw, tp"] as const;

/** Declining. One line per reason, because "why not" is the useful half of the answer — an ally
 *  who is told "i'm under attack too" knows nobody is coming and can run. */
export const BUSY_LINES = {
  attacked: [
    "i can't come there right now, i'm under attack too",
    "can't, they're in my base",
  ],
  fighting: [
    "i can't come there right now, i'm in a fight",
    "can't come, i'm busy",
  ],
  broken: [
    "can't come, my army is dead",
    "i have nothing left to send",
  ],
  small: [
    "can't come yet, i don't have an army",
    "no army yet, sorry",
  ],
} as const;

// --- what it is building ---------------------------------------------------------------------

/**
 * "i'm going footmen and riflemen" — the OPENING, announced once, near the top of the game.
 *
 * The one line a team game actually opens with, and it is a different statement from
 * `switchLine`: that one reports what production has BECOME, this one states what it is about
 * to be before there is any production to report.
 *
 * What it names is the TIER-1 army — `ComputerPlusAi.openerTalk` picks it — and not the
 * strategy's end state, which is not a decision this computer has made yet and is announced at
 * `STRATEGY_TIER` when it has. Every unit name is the GAME's (UnitStrings' `Name`), never typed
 * here, so a localized install says what it says. Two units at most, because a mix announced in
 * full is a list rather than a plan.
 */
export function openerLine(unitNames: readonly string[]): string {
  const said = unitNames.filter(Boolean).map(plural);
  if (!said.length) return "";
  return `i'm going ${said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}` : said[0]}`;
}

/** How many units the opener names — see `openerLine`. */
export const OPENER_UNITS = 2;

/**
 * When it says it, in seconds.
 *
 * A FLOOR of fourteen seconds, and then only once EVERY seat's greeting has gone out — not just
 * this one's. The greetings are staggered per slot (`GREET_AT` + `GREET_STAGGER` × player,
 * plus/chatter.ts), so on a full map the last "glhf" lands well after the twelve seconds this
 * used to wait: the openers interleaved with the greetings and the opening of the game read as
 * one scrolling wall. `ComputerPlusAi.openerTalk` works the second half out from the seats that
 * actually exist rather than from a guess at how many there are.
 *
 * Still early enough that it is a plan rather than a report — nothing is producing at fourteen
 * seconds either, which is also why what it names is the opening: at fourteen seconds the
 * strategy's own units are two buildings and a hall upgrade away from existing.
 */
export const OPENER_AT = 14;

/** Why the top of the mix moved, which is the half of the announcement that is worth reading. */
export type SwitchReason = "air" | "counter" | null;

/**
 * "switching to knights", "going hippogryphs to counter their air units".
 *
 * `first` is the opener — the first time this computer has anything to announce at all, which
 * reads as "going X" rather than as a switch, because nothing has been switched from yet.
 */
export function switchLine(unitName: string, reason: SwitchReason, first: boolean): string {
  const what = `${first ? "going" : "switching to"} ${plural(unitName)}`;
  if (reason === "air") return `${what} to counter their air units`;
  if (reason === "counter") return `${what} to counter their army`;
  return what;
}

/**
 * A unit type's display name as a player says it in chat: lowercase and plural.
 *
 * The name itself is the GAME's (`UnitDef.name`, i.e. UnitStrings' `Name`), never typed here, so
 * a localized install and a custom map both say what they say. Only the shape is ours:
 *
 *  · "-man" → "-men", which is the only irregular the melee roster actually contains (Rifleman,
 *    Footman is "footmen", Swordsman in a custom map) — except where the "man" is the whole root
 *    rather than the English suffix (`ROOT_MAN`);
 *  · a sibilant ending takes "-es" (Huntress → huntresses);
 *  · consonant + "-y" takes "-ies" (Harpy → harpies);
 *  · and a name with "of" in it pluralizes its HEAD rather than its tail — "druids of the claw",
 *    not "druid of the claws", which is the one that reads as a machine wrote it.
 */
/**
 * Names that merely END in "man" without being one, so the -men rule above them is wrong.
 *
 * The orc Shaman is the whole list the melee roster produces: it is a loan word whose plural is
 * "shamans", and Blizzard's own script says so — Orc08's `war3map.j` writes "priests and
 * shamans" in its comments. Kept as an exception rather than by dropping the rule, because the
 * rule is right for every compound the game actually ships (Rifleman, Footman) and those are the
 * names a teammate reads most.
 */
const ROOT_MAN: ReadonlySet<string> = new Set(["shaman"]);

export function plural(name: string): string {
  const said = name.toLowerCase().trim();
  const of = said.indexOf(" of ");
  if (of > 0) return `${plural(said.slice(0, of))}${said.slice(of)}`;
  if (said.endsWith("man") && !ROOT_MAN.has(said)) return `${said.slice(0, -3)}men`;
  if (/(s|x|z|ch|sh)$/.test(said)) return `${said}es`;
  if (/[^aeiou]y$/.test(said)) return `${said.slice(0, -1)}ies`;
  return `${said}s`;
}

// --- the clocks ------------------------------------------------------------------------------
// All ours. Nothing in the install describes a computer that talks, so — the standing rule for
// this whole directory (docs/computer-plus.md) — a number here is OURS unless it cites something.

/** Seconds between any two lines one computer says to its allies. A team game with three
 *  computers in it is three of these running at once, and the message area is small. */
export const TALK_GAP = 25;

/** …and between two calls for help. Longer: the situation that produces one lasts a while, and
 *  a computer that re-asked every time it looked would drown the channel it needs. */
export const HELP_CALL_GAP = 60;

/** How long an answered call stays answered — a second "help" from the same ally inside this is
 *  the same emergency, and the army is already walking to it. */
export const HELP_ANSWER_GAP = 30;

/**
 * Seconds between two computers ANSWERING the same call.
 *
 * One "help" is heard by every allied computer on the same frame, and without this every one of
 * them typed "omw" into the message area on that frame — three identical lines stacked on top of
 * each other, which reads as one player with a stuck key rather than as a team. It is the same
 * problem `GREET_STAGGER` solves for the greeting and it is solved the same way: the answer is
 * parked and each computer takes its turn.
 *
 * It is also the honest ORDER to answer in — the second computer decides whether to come while
 * the first one's army is already walking, which is what a team does.
 */
export const HELP_ANSWER_STAGGER = 2.5;

/**
 * How long a relief wave sticks to the job before the danger is re-checked at all.
 *
 * A grace period, and it exists because the check is made through THIS computer's eyes: an ally
 * calling from across the map is usually calling about a fight we cannot see yet, so a danger
 * test run the instant the army sets off would answer "no danger" and cancel the rescue on its
 * first step. Long enough to be most of the way there.
 */
export const HELP_GRACE = 20;

/**
 * …and how long the ally has to be OUT of danger before the rescue is called off.
 *
 * Not instant: a fight ebbs, and an army that turned around the moment the last visible enemy
 * stepped behind a tree would arrive nowhere twice. See `ComputerPlusAi.helpWave`, which is
 * where a cancelled rescue goes back to whatever the wave was doing before the call.
 */
export const HELP_CLEAR = 8;

/** How long a relief wave will keep trying before it gives up and goes home. An ally whose base
 *  fell while we were walking is an ally we cannot help, and standing in the wreckage of it is
 *  how the second base is lost too. */
export const HELP_TIMEOUT = 90;

/** How many distinct enemy PLAYERS have to be in our towns before it calls for help. Two: the
 *  request is "when its facing multiple opponents", and one opponent in your base is a melee
 *  game rather than an emergency. */
export const HELP_CALL_FOES = 2;

/**
 * How much better than what it last announced the new top of the mix has to be before it is
 * worth saying anything.
 *
 * Hysteresis, and it is not optional. `buildableMix` is a continuous re-weighting rather than a
 * decision (plus/plan.ts) — two rows within a few per cent of each other trade places every time
 * a producer finishes or a sighting ages out, and a computer that announced each of those would
 * be typing "switching to X" every `TALK_GAP` for the whole match. A quarter again is a real
 * change of plan; anything under it is the same plan breathing.
 */
export const SWITCH_MARGIN = 1.25;

/**
 * The hall tier at which a build is worth announcing at all — 2, the Keep/Stronghold/Halls of
 * the Dead/Tree of Ages.
 *
 * A floor rather than a moment: everything from tier 2 on is announced as it happens, and
 * nothing below it is announced ever. Below tier 2 the top of the mix is the OPENING — the same
 * Grunt the opener already named, since a strategy's own units are tier 2 and up in fourteen of
 * the twenty builds — so the only line this could produce down there is the one the developer
 * reported: "switching to grunts", said once a match, always, by every computer on the team.
 *
 * Tier 2 rather than a clock because that is when the decision is real. A player opens with what
 * their race opens with and commits to a build when the hall finishes upgrading and the tech
 * building behind it goes down; the announcement lands with the first row of the strategy that
 * `buildableMix` can actually produce, so what goes out is what is being trained rather than
 * what is intended.
 */
export const STRATEGY_TIER = 2;

/** …and how well the new unit has to answer what has been SEEN before the announcement says the
 *  enemy is the reason. `counterScore` is normalised so 1.0 is a plain trade (plus/counter.ts),
 *  so this is "noticeably better than an even fight" — below it the switch is the tech tree
 *  opening up, which needs no explaining to a teammate. */
export const COUNTER_TELL = 1.15;

// --- who it is hitting, and who is coming with it ---------------------------------------------

/**
 * The twelve melee player colours, by the game's OWN names for them.
 *
 * `UI\TriggerData.txt`'s `playercolor` enum — `Color00=…,PLAYER_COLOR_RED,…` through
 * `Color11=…,PLAYER_COLOR_BROWN,…` — lowercased and with the underscores opened out, which is
 * how a player types them. Nothing here is invented: red/blue/cyan/purple/yellow/orange/green/
 * pink/light gray/light blue/aqua/brown is the install's own list in the install's own order.
 *
 * A COLOUR is not a slot. `SetPlayerColor` can move one (`RtsController.playerColor`), which is
 * why the index into this list is asked of the host rather than assumed to be the seat number —
 * and it is also why the enemy is named by colour at all: a colour is what both players can see
 * on the minimap, and "hit player 4" is not something anybody says.
 */
export const COLOUR_NAMES = [
  "red", "blue", "cyan", "purple", "yellow", "orange",
  "green", "pink", "light gray", "light blue", "aqua", "brown",
] as const;

/**
 * The colour named in a line, as an index into `COLOUR_NAMES`, or -1.
 *
 * Longest match first, and that is not a tidiness rule: "light blue" contains "blue" and "light
 * gray" contains "gray", so a shortest-first scan reads every ally's call to hit light blue as a
 * call to hit blue — which is a different player, usually on a different side of the map.
 *
 * The spellings a player actually types are accepted alongside the install's ("grey" for gray,
 * "teal" for the two colours everybody calls teal), but nothing SAYS them: what goes out is
 * always `COLOUR_NAMES`, so the vocabulary this file reads and the vocabulary it writes stay one
 * list.
 */
export function namedColour(text: string): number {
  const said = fold(text);
  const aliases: ReadonlyArray<readonly [string, number]> = [
    ...COLOUR_NAMES.map((c, i) => [c, i] as const),
    ["grey", 8], ["light grey", 8], ["gray", 8], ["teal", 2], ["dark green", 10],
  ];
  let best = -1;
  let bestLen = 0;
  for (const [word, index] of aliases) {
    if (word.length <= bestLen) continue;
    if (!said.includes(` ${word} `)) continue;
    best = index;
    bestLen = word.length;
  }
  return best;
}

/**
 * WHAT A PLAYER IS CALLED — the race they are playing, and where they sit when that is not
 * enough.
 *
 * "im going to hit the undead" is what a person says, and it is a better name than the colour
 * for the reason the colour was chosen in the first place: it is what the teammate already
 * knows. A race says what is coming — a teammate told "the undead" knows to expect Ghouls, and
 * knows which of their own units answer them — while "purple" is a swatch that has to be found
 * on the minimap before it means anything at all.
 *
 * A race is not unique, so it is qualified only when it has to be: TWO opponents playing the
 * same race are told apart by WHERE THEY SIT ("the undead at the top", "the human in the
 * middle"), and one of a kind is simply "the orc". That order is the whole rule — a position
 * nobody needs is noise, and this is chat.
 *
 * Both ends run this same function over the same seats, which is what makes the line readable
 * back: the speaker composes a phrase from it and every listener resolves one with it
 * (`namedPlayer`), so the vocabulary written and the vocabulary read stay one list exactly as
 * `COLOUR_NAMES` does. The seat list itself is the LOBBY's — `PlusHost.startLocations` plus
 * `PlusHost.playerRace`, both of them things a person reads off the lobby and the minimap
 * before a unit has moved, which is the same standing as the start locations the scout already
 * tours (docs/computer-plus.md).
 */
export const RACE_WORDS: Record<PlayableRace, string> = {
  human: "human",
  orc: "orc",
  undead: "undead",
  nightelf: "night elf",
};

/**
 * …and the spellings a player actually types for them.
 *
 * Read-only, like the colour aliases: what a computer SAYS is always `RACE_WORDS`, so there is
 * one vocabulary going out and a forgiving one coming in. Longest match first for the same
 * reason "light blue" needs it — "night elf" contains "elf", and both happen to mean the same
 * race here, but the scan is shared and the rule has to hold for it.
 */
const RACE_ALIASES: ReadonlyArray<readonly [string, PlayableRace]> = [
  ["human", "human"], ["humans", "human"],
  ["orc", "orc"], ["orcs", "orc"],
  ["undead", "undead"], ["ud", "undead"],
  ["night elf", "nightelf"], ["night elves", "nightelf"], ["nightelf", "nightelf"],
  ["elf", "nightelf"], ["elves", "nightelf"], ["ne", "nightelf"],
];

/** The race named in a line, or null. Longest match first (see `RACE_ALIASES`). */
export function namedRace(text: string): PlayableRace | null {
  const said = fold(text);
  let best: PlayableRace | null = null;
  let bestLen = 0;
  for (const [word, race] of RACE_ALIASES) {
    if (word.length <= bestLen) continue;
    if (!said.includes(` ${word} `)) continue;
    best = race;
    bestLen = word.length;
  }
  return best;
}

/**
 * WHERE ON THE MAP a player sits, in the words a person uses for it.
 *
 * Said of a player only when their race alone does not name them, so this list is short on
 * purpose: two of a race is a line, three is a line with a middle to it, and four is the only
 * case that needs both axes at once.
 */
export type MapSpot =
  | "top" | "bottom" | "left" | "right" | "middle"
  | "top left" | "top right" | "bottom left" | "bottom right";

/** …and how it is said. The preposition is not decoration — "the human in the middle" and "the
 *  undead at the top" are what a person types, and "at the middle" is not. */
const SPOT_PHRASE: Record<MapSpot, string> = {
  top: "at the top",
  bottom: "at the bottom",
  left: "on the left",
  right: "on the right",
  middle: "in the middle",
  "top left": "in the top left",
  "top right": "in the top right",
  "bottom left": "in the bottom left",
  "bottom right": "in the bottom right",
};

/** One playing seat, as the naming reads it: where it starts and what it is playing. `race` is
 *  null for a seat whose race this computer has no business knowing (an empty slot, a map that
 *  never said) — such a seat is named by colour instead. */
export interface PlayerSeat {
  player: number;
  race: PlayableRace | null;
  x: number;
  y: number;
}

/** What one player is called: the race, the position that tells them from the others playing it
 *  (null when nothing does), and the phrase both halves compose to. */
export interface PlayerName {
  player: number;
  race: PlayableRace;
  spot: MapSpot | null;
  phrase: string;
}

/**
 * Name every seat that can be named, keyed by player.
 *
 * A seat missing from the result has no race name — either its race is unknown, or it is one of
 * four the map's own geometry cannot separate (two starts in the same quarter). The caller falls
 * back to the colour there, which is why nothing here ever returns an AMBIGUOUS name: a name
 * that fits two players is worse than a swatch, because an ally acts on it.
 *
 * The SPEAKER is expected to be left out by the caller. That keeps the two ends symmetric —
 * `line.from` is known to every listener — and it is also how a person talks: an undead player
 * saying "the undead" means the other one.
 */
export function playerNames(seats: readonly PlayerSeat[]): Map<number, PlayerName> {
  const out = new Map<number, PlayerName>();
  const byRace = new Map<PlayableRace, PlayerSeat[]>();
  for (const s of seats) {
    if (!s.race) continue;
    const group = byRace.get(s.race);
    if (group) group.push(s);
    else byRace.set(s.race, [s]);
  }
  for (const [race, group] of byRace) {
    const spots = spotsFor(group);
    for (const s of group) {
      const spot = spots.get(s.player) ?? null;
      if (group.length > 1 && !spot) continue; // unnameable — the colour will have to do
      out.set(s.player, {
        player: s.player,
        race,
        spot,
        phrase: spot ? `the ${RACE_WORDS[race]} ${SPOT_PHRASE[spot]}` : `the ${RACE_WORDS[race]}`,
      });
    }
  }
  return out;
}

/**
 * Which of these players is which, told apart by their start locations alone.
 *
 * Relative rather than absolute, and that is the point: the words have to mean the same thing to
 * the speaker and to the listener, and "the undead at the top" is a comparison between the two
 * undead players rather than a claim about the map's own halves. Two starts a hundred units
 * apart on a big map still have a top one, and that is exactly how a person would point at them.
 *
 * The AXIS is whichever the group is more spread along — four starts down one side of a map are
 * top-to-bottom, not left-to-right — and `+y is north` is the world's own convention (the same
 * one the minimap prints), so the largest y is the top.
 *
 * FOUR or more takes both axes at once, off the group's own centre, and any quarter holding two
 * of them names NEITHER: an ambiguous name is worse than no name (see `playerNames`).
 */
function spotsFor(group: readonly PlayerSeat[]): Map<number, MapSpot | null> {
  const out = new Map<number, MapSpot | null>();
  if (group.length < 2) {
    for (const s of group) out.set(s.player, null);
    return out;
  }
  const xs = group.map((s) => s.x);
  const ys = group.map((s) => s.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  if (group.length <= 3) {
    const vertical = maxY - minY >= maxX - minX;
    const order = [...group].sort((a, b) => (vertical ? b.y - a.y : a.x - b.x));
    const words: MapSpot[] = vertical
      ? (order.length === 2 ? ["top", "bottom"] : ["top", "middle", "bottom"])
      : (order.length === 2 ? ["left", "right"] : ["left", "middle", "right"]);
    order.forEach((s, i) => out.set(s.player, words[i]));
    return out;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const taken = new Map<MapSpot, number>();
  for (const s of group) {
    const spot = `${s.y >= cy ? "top" : "bottom"} ${s.x < cx ? "left" : "right"}` as MapSpot;
    out.set(s.player, spot);
    taken.set(spot, (taken.get(spot) ?? 0) + 1);
  }
  for (const s of group) {
    const spot = out.get(s.player);
    if (spot && (taken.get(spot) ?? 0) > 1) out.set(s.player, null);
  }
  return out;
}

/**
 * The player a heard line names, or -1 — the reading half of `playerNames`.
 *
 * The race comes first and the position only decides between players already sharing one, which
 * is the same order the phrase is built in. Longest spot first, for the reason `namedColour`
 * needs it: "in the top left" contains "top", so a shortest-first scan reads a call on the
 * top-left undead as a call on the undead at the top — a different player.
 *
 * A line naming a race that TWO of these players are playing with no position in it names
 * nobody, deliberately: the army would otherwise walk at whichever seat happened to be scanned
 * first.
 */
export function namedPlayer(text: string, names: ReadonlyMap<number, PlayerName>): number {
  const race = namedRace(text);
  if (!race) return -1;
  const group = [...names.values()].filter((n) => n.race === race);
  if (!group.length) return -1;
  if (group.length === 1) return group[0].player;
  const said = fold(text);
  let best = -1;
  let bestLen = 0;
  for (const n of group) {
    if (!n.spot || n.spot.length <= bestLen) continue;
    if (!said.includes(` ${n.spot} `)) continue;
    best = n.player;
    bestLen = n.spot.length;
  }
  return best;
}

/**
 * "im going to hit the undead." Said on the allies channel when the wave sets off at a PLAYER.
 *
 * `name` is a whole NAME rather than a colour word — "the undead", "the human in the middle", or
 * a bare colour when neither is available — so nothing here may glue anything onto the end of
 * it. That is why the possessive form this used to have ("attacking blue's base") is gone: "the
 * undead at the top's base" is not a sentence, and the base is what a wave is walking at anyway.
 */
export function attackLine(name: string): readonly string[] {
  return [
    `im going to hit ${name}`,
    `attacking ${name}`,
    `going in on ${name}`,
    `im hitting ${name} now`,
  ];
}

/**
 * "im coming with you."
 *
 * The only answer there is. An ally that is NOT interested says nothing at all — which is the
 * developer's own rule and is also how a team game reads: silence is the ordinary answer to
 * "im hitting blue", and a computer that typed "no" every time somebody attacked would be the
 * loudest thing on the channel.
 */
export const JOIN_LINES = ["im coming with you", "coming with you", "ill join you"] as const;

/**
 * YES to a rally ("attack!", "lets hit the undead") — see `AllyCall` for why a rally, unlike an
 * announcement, is always answered. Wide, because one "attack" is answered by every allied
 * computer on the team and four of them saying the same word reads as one stuck key.
 *
 * Every line reads as `joining` (the anchored agreements in `JOINING`), so no teammate hears
 * another's yes as a fresh request.
 */
export const RALLY_ACCEPT_LINES = [
  "ok, coming with you", "im in", "ok im in", "right behind you", "on it", "count me in",
  "ill join you", "yep, im coming with you", "sure, right behind you",
] as const;

/** …already doing it: the wave is attacking the very player the rally is about. */
export const RALLY_ALREADY_LINES = ["already on it", "already there", "already hitting them"] as const;

/**
 * NO to a rally, and WHY — the useful half of the answer, exactly as it is for a call for help
 * (`BUSY_LINES`): a player told "my army is too small" attacks alone knowing it, or waits.
 *
 * Every line opens with a decline `BUSY` reads ("can't join", "not yet", "too early", "wait a",
 * "give me a"), which is what keeps "can't join, my base is under attack" from being heard as a
 * call for help by the next computer along.
 */
export const RALLY_BUSY_LINES = {
  attacked: ["can't join, my base is under attack", "not now, they're in my base", "can't join, i'm getting hit at home"],
  fighting: ["can't come right now, i'm in a fight", "not now, i'm fighting"],
  creeping: ["can't join, i'm creeping", "not yet, finishing this camp first"],
  broken: ["can't join, my army is dead", "can't attack, i have nothing left"],
  small: ["not yet, i don't have an army", "give me a minute, my army is too small"],
  notReady: ["too early, i'm not ready yet", "not yet, need a bit more time", "wait a bit, still building up"],
  helping: ["can't join, i'm helping an ally", "can't join, i'm helping someone else"],
} as const;

/** How long one computer's answer to a rally stands — a player typing "attack attack ATTACK" is
 *  asking once, and four computers answering all three is twelve lines of chat. */
export const RALLY_ANSWER_GAP = 20;

/** Seconds before the same wave announces a target again, so a wave that re-aims at the same
 *  player mid-push does not re-announce it. Longer than `TALK_GAP`: an attack is one event. */
export const ATTACK_TELL_GAP = 45;

/** …and between two of these computers ANSWERING one announcement, for the same reason
 *  `HELP_ANSWER_STAGGER` exists: every allied computer hears it on the same frame. */
export const JOIN_STAGGER = 2.5;

/** How long a computer that said "im coming with you" holds that objective before its own army
 *  manager is allowed to re-decide. A push across a melee map is about this long, and the point
 *  of the promise is that it is kept for the length of the trip rather than abandoned at the
 *  first thing the wave sees on the way. */
export const JOIN_TIMEOUT = 75;

// --- hitting together ------------------------------------------------------------------------
// Asked for in as many words: Computer+ players "should also organize hits/attacks together
// (especially in 2v2)". Three pieces, all OURS — nothing in the install describes an AI team:
//
//   · the SAME PLAYER. An ally's announcement names an opponent, and for `TEAM_FOCUS` seconds
//     after it a wave of ours that sets off at a player goes at THAT one (`teamFocus`). Two
//     armies on two bases is two half-attacks; two on one is an attack.
//   · JOINING IT. An announcement is answered on the same bar a rally is — an army big enough
//     to be one, and the difficulty's earliest attack — rather than only when this computer's
//     own wave clock happened to be open at that second (`answerAttack`).
//   · ARRIVING TOGETHER. The announcer that hears "im coming with you" stops `ESCORT_STAGE` short
//     of the target and waits for that ally's army to be within `ESCORT_NEAR` of its own — for
//     at most `ESCORT_HOLD` — so the two waves go in as one instead of one after the other
//     (`awaitEscort`). The promise itself is only good for `ESCORT_WAIT`: a wave that has not
//     reached the staging point by then has been doing something else.

/** How long an ally's named target steers where OUR waves go. About the length of one push. */
export const TEAM_FOCUS = 120;
/** How far short of the objective an announcer waits for an ally that said it is coming — past
 *  a tower's reach (Guard Tower 700, Spirit Tower 700) and a base's own spread. */
export const ESCORT_STAGE = 1800;
/** …how close the ally's army has to be for the two to be "together". */
export const ESCORT_NEAR = 1200;
/** …the longest the announcer holds for it. An ally that is not there by then is not coming. */
export const ESCORT_HOLD = 30;
/** …and how long a "coming with you" stays a reason to hold at all. */
export const ESCORT_WAIT = 120;

/**
 * How much stronger than everything we have at home the enemy standing IN it has to be before
 * one opponent counts as OVERRUN.
 *
 * The second reason to call for help, beside `HELP_CALL_FOES`. Two opponents in your base is an
 * emergency by arithmetic; ONE opponent in your base is an ordinary melee game right up until
 * it is not, and the difference is not how many players there are — it is whether what is
 * standing in the base can answer what walked into it. Priced with plus/power.ts, the same
 * √Σ(dps × hp) the AI already uses to decide whether it can take a fight, so "overrun" means
 * the same thing here as "we would lose this" does everywhere else.
 *
 * A HALF again, rather than merely "more": a raid the defence is losing narrowly is a fight, and
 * a teammate walking across the map arrives after it. This is the bar at which the base goes.
 */
export const OVERRUN_EDGE = 1.5;

/** …and how many enemy BODIES have to be standing in the towns before the ratio is asked at all.
 *  Two, because a player with nothing at home is outweighed by any single unit that wanders in,
 *  and one Ghoul at a Ziggurat is a harasser rather than an overrun. */
export const OVERRUN_BODIES = 2;
