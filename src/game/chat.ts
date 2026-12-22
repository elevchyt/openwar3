// In-game chat: who a message reaches, and what it reads as.
//
// Kept pure — no DOM, no sim, no wire — because the two rules worth being sure of are both
// decidable from data alone, and both are easy to get subtly wrong:
//
//   • WHO HEARS IT. "Allies" is not a team number. Alliances are a DIRECTED per-pair matrix
//     (src/sim/alliances.ts), so allied chat has to ask blizzard.j's own question —
//     PlayersAreCoAllied, which reads ALLIANCE_PASSIVE in BOTH directions — rather than
//     compare teams. A player who has granted you passive but not been granted it back is
//     not your ally and must not read your chat.
//   • WHAT IT SAYS. Every word of it is the game's: `UI\FrameDef\GlobalStrings.fdf` carries
//     the entry-line prompts (COLON_MESSAGE_ALL "To All:", COLON_MESSAGE_ALLIES "To Allies:",
//     COLON_MESSAGE_PLAYER "To %s:", and COLON_MESSAGE_SINGLEPLAYER "Message:" — because with
//     nobody to address, the game does not ask who) and the recipient tags a received line
//     wears (CHAT_RECIPIENT_ALL "[All]", CHAT_RECIPIENT_ALLIES "[Allies]", …). None of it is
//     spelled here, so a localized install says what it says.
//
// The sender is NEVER carried in a chat message from the wire. Same rule the command stream
// runs on (src/net/commandLink.ts): identity comes from the relay's own stamp, or a client
// could speak as anybody.

import { censorText } from "../net/wordFilter";

/** Who a message is addressed to. The `all`/`allies` pair is what the two send keys bind to
 *  (Enter and Ctrl+Enter); `private` is one player alone —
 *  the game's Send to Player, which our F12 panel no longer offers (ui/chatDialog.ts). */
export type ChatScope = "all" | "allies" | "observers" | "private";

export interface ChatTarget {
  scope: ChatScope;
  /** The recipient, for `private` only. */
  player?: number;
}

/** One line as it happened: who said it, what they said, and who they said it to. */
export interface ChatLine {
  from: number;
  text: string;
  target: ChatTarget;
}

/** What the model needs to know about the match to route a line. */
export interface ChatWorld {
  /** Every seated player, the sender included. */
  players(): readonly number[];
  /** blizzard.j's PlayersAreCoAllied — BOTH directions of ALLIANCE_PASSIVE. */
  coAllied(a: number, b: number): boolean;
  /** Is this player watching rather than playing? A single-player watcher (Observer Mode) or
   *  a seat on a LAN game's Observers bench (MeleeConfig.observers). */
  isObserver(player: number): boolean;
}

/**
 * Who receives a line, the sender included — you see your own chat, which is not a detail to
 * skip: it is the only confirmation that a message was sent at all.
 *
 * A private message reaches exactly two people, and reaches the sender even when they addressed
 * somebody who has since left, so a message never silently evaporates.
 */
export function chatRecipients(line: ChatLine, world: ChatWorld): number[] {
  const { from, target } = line;
  const all = world.players();
  // A WATCHER's line reaches the other watchers and nobody else, whatever it was addressed to.
  // The bench is outside the game: an observer sees the whole map, so anything it says to a
  // player is a scouting report. The authority applies it (`observerLine` re-tags the line
  // before it is relayed), so a client's own choice of audience cannot widen it.
  if (world.isObserver(from)) return all.filter((p) => p === from || world.isObserver(p));
  switch (target.scope) {
    case "all":
      return all.slice();
    case "allies":
      return all.filter((p) => p === from || world.coAllied(from, p));
    case "observers":
      return all.filter((p) => p === from || world.isObserver(p));
    case "private": {
      const to = target.player;
      return to === undefined || to === from ? [from] : [from, to];
    }
  }
}

/**
 * Has this player anyone to address as "Allies"?
 *
 * The same question `chatRecipients` asks, over everyone but themselves — so a lone player,
 * or one in a free-for-all, has no allied audience at all and the entry line has only one
 * mode to be in. Asked of the alliance matrix rather than of team numbers, for the reason at
 * the top of this file: a one-way passive grant is not an alliance.
 */
export function hasChatAllies(player: number, world: ChatWorld): boolean {
  return world.players().some((p) => p !== player && world.coAllied(player, p));
}

/** The GlobalStrings this module speaks with — passed in, never spelled out. */
export interface ChatStrings {
  (key: string): string | undefined;
}

/**
 * The entry line's prompt: "To All:", "To Allies:", "To Player 2:" — or plain "Message:" in a
 * single-player game, which is the game's own behaviour and not a shortcut. `COLON_MESSAGE_PLAYER`
 * is a `%s` format, the only one of the five that is.
 */
export function chatPrompt(
  target: ChatTarget,
  multiplayer: boolean,
  nameOf: (player: number) => string,
  strings: ChatStrings,
): string {
  if (!multiplayer) return strings("COLON_MESSAGE_SINGLEPLAYER") ?? "Message:";
  switch (target.scope) {
    case "allies":
      return strings("COLON_MESSAGE_ALLIES") ?? "To Allies:";
    case "observers":
      return strings("COLON_MESSAGE_OBSERVERS") ?? "To Observers:";
    case "private":
      return (strings("COLON_MESSAGE_PLAYER") ?? "To %s:").replace(
        "%s",
        target.player === undefined ? "" : nameOf(target.player),
      );
    case "all":
      return strings("COLON_MESSAGE_ALL") ?? "To All:";
  }
}

/**
 * The bracketed audience tag a received line wears — the CHANNEL it was said on, which is
 * the only thing that decides it. An ally who types on the all-channel is `[All]`, not
 * `[Allies]`: the tag reports where the line was sent, never what the sender is to you.
 *
 * Every line carries one, a skirmish against computers included. That last part is a
 * DELIBERATE DEVIATION, asked for by the developer: the real client drops the tag when there
 * is nobody else to address (which is also why the entry line reads a flat "Message:" —
 * `chatPrompt` still does that). Here the channel is always named, so the two send keys can
 * be told apart on screen wherever they are used.
 */
export function chatRecipientTag(target: ChatTarget, strings: ChatStrings): string {
  switch (target.scope) {
    case "allies":
      return strings("CHAT_RECIPIENT_ALLIES") ?? "[Allies]";
    case "observers":
      return strings("CHAT_RECIPIENT_OBSERVERS") ?? "[Observers]";
    case "private":
      return strings("CHAT_RECIPIENT_PRIVATE") ?? "[Private]";
    case "all":
      return strings("CHAT_RECIPIENT_ALL") ?? "[All]";
  }
}

/**
 * The dot drawn between the audience tag and the speaker's name — U+2022 BULLET.
 *
 * A DELIBERATE DEVIATION, asked for by the developer: the real client has nothing like it.
 * It exists because the name beside it follows the Ally Color Mode filter (see `formatChatLine`),
 * so in mode 3 every ally reads teal and every enemy red and no line says WHO spoke. The dot
 * keeps the speaker's own player colour in every mode, so the two readings sit side by side.
 *
 * Friz Quadrata TT is Latin-only and has no glyph for it, so it falls through the font stack
 * per glyph like any other non-Latin character (ui/gameFont.ts) — which is why it is a plain
 * round dot and not something the game's own face would have to draw.
 */
export const CHAT_PLAYER_DOT = "\u2022";

/**
 * Is this line's speaker worth a colour dot?
 *
 * Two conditions, and both are about whether there is anybody to be told apart:
 *
 *  • More than two people PLAYING, the bench excluded. With one opponent a line is yours or
 *    it is theirs, and the tag and the name already say which.
 *  • The speaker is not a WATCHER. An observer is on nobody's side, wears no player colour
 *    the filter could ever have moved, and already carries a tag of its own (`observerLine`
 *    re-tags every line it says `[Observers]`) — so a dot in front of it would be answering
 *    a question nothing asked, in whatever colour the seat number happened to land on.
 */
export function chatShowsPlayerDot(line: ChatLine, world: ChatWorld): boolean {
  if (world.isObserver(line.from)) return false;
  return world.players().filter((p) => !world.isObserver(p)).length > 2;
}

/**
 * One line as WC3 markup, ready for the message area and the log: the audience tag, the
 * speaker's colour dot, then the speaker's name in the speaker's own colour, then the text.
 *
 *     [All] • Player 2: gl hf
 *
 * The TAG LEADS — that is the order the real client draws (a multiplayer shot the developer
 * measured this against: `[All]` in plain white at the head of every line, the name after it
 * carrying the only colour). Reading the pieces off GlobalStrings is not enough to get this
 * right: `CHAT_RECIPIENT_ALL` is just "[All]" and nothing in any data file says where it goes,
 * because the engine composes the line in code.
 *
 * The tag is the one piece that never takes a colour — it is the channel, not a speaker, and
 * it stays the message area's own white while the name beside it wears the player's.
 *
 * The DOT is the one piece that never follows the Ally Color Mode filter: `colorOf` is the
 * world's answer (blue-you / teal-ally / red-enemy in mode 3) while `dotColorOf` is always the
 * player's own colour, which is the whole point of it — see `CHAT_PLAYER_DOT`. Passing no
 * `dotColorOf` draws no dot, which is what a game of two answers (`chatShowsPlayerDot`).
 *
 * The name carries the colour and the message does NOT — a player cannot colour their own
 * chat by typing `|cff...` into it, because the text is escaped by the renderer's markup pass
 * only for the parts we build. So the message body is stripped of markup codes here: left in,
 * a player could paint their message, forge a `|n` line break, or open a colour span that
 * bleeds into every line drawn after theirs.
 */
export function formatChatLine(
  line: ChatLine,
  nameOf: (player: number) => string,
  colorOf: (player: number) => string | null,
  strings: ChatStrings,
  /** The speaker's OWN colour, for the leading dot — or null/omitted for no dot. */
  dotColorOf?: ((player: number) => string | null) | null,
): string {
  const tag = chatRecipientTag(line.target, strings);
  const said = paint(nameOf(line.from), colorOf(line.from));
  const dot = dotColorOf ? `${paint(CHAT_PLAYER_DOT, dotColorOf(line.from))} ` : "";
  return `${tag ? `${tag} ` : ""}${dot}${said}: ${stripMarkup(line.text)}`;
}

/** A piece of a chat line in a colour, or bare when there is none to give it. */
function paint(text: string, color: string | null): string {
  return color ? `|c${color}${text}|r` : text;
}

/** The line as the room should SEE it: a watcher's line wears the `[Observers]` tag whatever
 *  audience the watcher's own entry line named, because that is the audience it reached
 *  (`chatRecipients`). Anybody else's line is left as it was addressed. */
export function observerLine(line: ChatLine, world: ChatWorld): ChatLine {
  return world.isObserver(line.from) && line.target.scope !== "observers"
    ? { ...line, target: { scope: "observers" } }
    : line;
}

/** Strip WC3 markup codes from player-typed text — see formatChatLine. */
export function stripMarkup(text: string): string {
  return text.replace(/\|[cC][0-9a-fA-F]{8}/g, "").replace(/\|[rRnN]/g, "");
}

/** The longest message the game accepts. WC3's own chat edit box stops here, and a cap is
 *  also what stops a peer flooding every other player's message area from one keystroke. */
export const CHAT_MAX_LENGTH = 127;

/**
 * A line as it is SAID to somebody: the words the filter refuses replaced (net/wordFilter.ts).
 *
 * The authority censors what it hands to the players and nobody else: the map's script and the
 * computers hear what was typed ("-hell" is a map's difficulty command), and so does a replay,
 * which must raise the same triggers whatever the list says the day it is watched. The screen
 * censors again, because the line may come from an older host.
 */
export function saidLine(line: ChatLine): ChatLine {
  const text = censorText(line.text);
  return text === line.text ? line : { ...line, text };
}

/** Trim and cap a typed message; empty means "nothing was said", and nothing is sent. */
export function sanitizeChat(text: string): string {
  return stripMarkup(text).trim().slice(0, CHAT_MAX_LENGTH);
}
