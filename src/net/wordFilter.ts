// What a multiplayer name may be and what a chat line may say. OURS — Battle.net filtered
// names on its own servers, and nothing in the install says how — so the lists are the
// developer's (src/net/words/) and the rules are the ones written here:
//
//   • A NAME with a bad word anywhere in it is replaced WHOLE by a positive word and a noun,
//     "WarmTheory". A name is judged harder than a sentence, because a name is written without
//     spaces: "xXBigDickXx", "n1gg3r" and "BIGDICK" are all read.
//   • A MESSAGE has only the bad word replaced, with `CENSORED`, and only as a WORD: "pass the
//     grass" is left alone.
//
// Pure, with the lists handed in (`loadWordLists`): the app does it in wordLists.ts, a headless
// test off the disk. With no lists loaded nothing is bad.
//
// Both ends ask. A player's own name is cleaned as it is typed, and everybody else's as it
// arrives (`cleanServerMessage`), since the other end may be an older client. A received name's
// replacement is therefore a function of the NAME, so every machine in the room calls that
// player the same thing.
import type { PeerInfo, RoomInfo, ServerMessage } from "./protocol";

/** What stands where a bad word stood. */
export const CENSORED = "@#%!";

/** The longest name made here — a player row has room for little more. */
const MADE_NAME_MAX = 15;

/**
 * The entries a name is searched for ANYWHERE, inside a longer run of letters. Only those that
 * do not turn up inside ordinary words (checked against /usr/share/dict, 2026-12-01): "ass" is
 * in "Hassan", "hell" in "Michelle", "cum" in "document", and stay whole words.
 */
const NAME_STEMS = [
  "arschloch", "arsehole", "asshole", "bastard", "bitch", "blowjob", "cock", "cocksuck", "cunt", "dick",
  "dildo", "fagg", "fuck", "fuk", "jackoff", "jizz", "kurwa", "masturbat", "motherf", "nazi",
  "nigga", "nigger", "nutsack", "penis", "phuck", "porn", "pussy", "retard", "schlampe", "scrotum",
  "shemale", "shit", "slut", "testicle", "vagina", "wetback", "whore", "wichser",
];

/** Words of the two lists no name is made of: fine alone, not in front of (or after) whatever
 *  the dice put beside them ("SexyChild", "LovelyCancer", "SupremeRace"). */
const NOT_IN_A_NAME = new Set((
  "sexy seductive kissable ravishing luscious juicy shapely pleasurable drool desire "
  + "abuse alcohol baby black blow boy breast bra cancer child childhood daughter dead death depression disease "
  + "drunk fat female funeral girl girlfriend hate hell hurt illegal infection kid kill male master native race "
  + "sex screw sick skin son strip suck touch virus white wife woman yellow brown mom dad mother father sister "
  + "brother grandmother grandfather husband boyfriend pregnancy suicide the a you it can will if one two she "
  + "many most other might being few anything anybody anywhere nobody nothing somewhere maybe whereas beyond "
  + "while following go let"
).split(/\s+/));

interface Filter {
  /** A bad word and the character before it (group 1), anywhere in a line. */
  inText: RegExp;
  allowed: Set<string>;
  positive: string[];
  nouns: string[];
}

let filter: Filter | null = null;

const lines = (text: string): string[] =>
  text.split(/\r\n|\r|\n/).map((l) => l.trim().toLowerCase()).filter(Boolean);

const capital = (w: string): string => w[0].toUpperCase() + w.slice(1);

/** One list entry as a pattern. A letter held down is the same letter ("fuuuck"), but only from
 *  three up, or from one past a letter the word doubles already: "woop" is not "wop". */
function pattern(entry: string): string {
  const word = "[\\p{L}\\p{N}]*";
  // A stray ";" is the list's own typo ("nigger;").
  const body = entry.replace(/;+$/, "");
  const core = body.replace(/^\*|\*$/g, "");
  const out = core.replace(/([a-z])\1*|[\s-]+|[^a-z\s-]/g, (run, letter: string | undefined) => {
    if (letter) return `(?:${letter}{${Math.max(3, run.length + 1)},}|${letter}{${run.length}})`;
    if (/[\s-]/.test(run)) return "[\\s_-]+";
    return run.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  });
  return (body.startsWith("*") ? word : "") + out + (body.endsWith("*") ? word : "");
}

/** Give the filter its lists (src/net/words/), as the text of the files. */
export function loadWordLists(lists: { bad: string; allowed: string; positive: string; nouns: string }): void {
  // Longest first, so "mother fucker" is taken whole before "fucker" is.
  const bad = [...new Set(lines(lists.bad))].filter((l) => /[^*;\s]/.test(l)).sort((a, b) => b.length - a.length);
  filter = {
    // The character before is CAPTURED rather than looked behind at: a look-behind is a syntax
    // error in the older Safari a hosted build may be opened in.
    inText: new RegExp(`(^|[^\\p{L}\\p{N}])(${bad.map(pattern).join("|")})(?![\\p{L}\\p{N}])`, "giu"),
    allowed: new Set(lines(lists.allowed)),
    positive: lines(lists.positive),
    nouns: lines(lists.nouns),
  };
  // A name made here must be one this filter would let through ("screw" is on both lists).
  const usable = (w: string): boolean => /^[a-z]{2,}$/.test(w) && !NOT_IN_A_NAME.has(w) && !isBadName(capital(w));
  filter.positive = [...new Set(filter.positive.filter(usable))];
  filter.nouns = [...new Set(filter.nouns.filter(usable))];
}

/** The line as it is said: every bad word in it replaced, and nothing else touched. */
export function censorText(text: string): string {
  const f = filter;
  if (!f) return text;
  return text.replace(f.inText, (all, before: string, word: string) =>
    f.allowed.has(word.toLowerCase()) ? all : before + CENSORED);
}

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" };

/** Does this name say something on the list, however it is spelled together? */
export function isBadName(name: string): boolean {
  const f = filter;
  if (!f) return false;
  const bad = (s: string): boolean => censorText(s) !== s;
  // As words: the name as typed, then cut where its capitals and its digits cut it.
  const camel = name
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2");
  if (bad(name) || bad(camel) || bad(camel.replace(/\p{N}+/gu, " "))) return true;
  // Digits standing for letters, in a word that has letters too ("455" is a number).
  const unleet = name.toLowerCase().replace(/[^\s_.-]+/g, (w) =>
    /\p{L}/u.test(w) ? w.replace(/[013457@$!]/g, (c) => LEET[c]) : w);
  if (bad(unleet)) return true;
  // Spelled out one letter at a time: "f.u.c.k", "n_i_g_g_e_r".
  const tokens = unleet.split(/[^\p{L}]+/u).filter(Boolean);
  if (tokens.length > 2 && tokens.every((t) => t.length === 1) && bad(tokens.join(""))) return true;
  // And run together, the unmistakable ones — in a word that is not an ordinary one.
  return [name.toLowerCase(), unleet].some((s) =>
    s.split(/[^\p{L}]+/u).some((w) => {
      let rest = w;
      for (const ok of f.allowed) if (rest.includes(ok)) rest = rest.split(ok).join(" ");
      return NAME_STEMS.some((stem) => rest.includes(stem));
    }));
}

/** A positive word and a noun: "WarmTheory". */
export function makeName(random: () => number): string {
  const f = filter;
  if (!f?.positive.length || !f.nouns.length) return "Player";
  const pick = (list: string[]): string => capital(list[Math.min(list.length - 1, Math.floor(random() * list.length))]);
  for (let i = 0; i < 50; i++) {
    const a = pick(f.positive);
    const b = pick(f.nouns);
    const name = a + b;
    // Judged again as a whole: two good words can meet in a bad one.
    if (a !== b && name.length <= MADE_NAME_MAX && !isBadName(name)) return name;
  }
  return "Player";
}

/** Numbers that follow from a name, so that every machine makes the same replacement for it. */
function seededBy(name: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) + 0x9e3779b9 | 0;
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  };
}

/** The name if it may stand, else a made one — the SAME one for the same name everywhere, unless
 *  `random` is given (a player's own name, which is remembered rather than made again). */
export function cleanName(name: string, random: () => number = seededBy(name)): string {
  return isBadName(name) ? makeName(random) : name;
}

const cleanPeer = (p: PeerInfo): PeerInfo => ({ ...p, name: cleanName(p.name) });

/** A room's host name, and that name where the room's own is made of it ("Local Game (%s)"). */
function cleanRoom<R extends RoomInfo>(r: R): R {
  const hostName = cleanName(r.hostName);
  const name = hostName === r.hostName ? r.name : r.name.split(r.hostName).join(hostName);
  return { ...r, hostName, name: censorText(name) };
}

/** A relay's game list, with every name in it cleaned. */
export const cleanRooms = (rooms: RoomInfo[]): RoomInfo[] => rooms.map(cleanRoom);

/** A relay message with every player's name cleaned: the one door they all come in by. */
export function cleanServerMessage(m: ServerMessage): ServerMessage {
  switch (m.t) {
    case "rooms": return { ...m, rooms: cleanRooms(m.rooms) };
    case "created": return { ...m, room: cleanRoom(m.room), you: cleanPeer(m.you) };
    case "joined": return { ...m, room: cleanRoom(m.room), you: cleanPeer(m.you), peers: m.peers.map(cleanPeer) };
    case "peer-join": return { ...m, peer: cleanPeer(m.peer) };
    case "peer-rejoin": return { ...m, peer: cleanPeer(m.peer) };
    default: return m;
  }
}

/** The same for names inside a host's seating or start message (an older host's are raw). */
export function cleanNamed<T extends { name?: string }>(rows: T[]): T[] {
  return rows.map((r) => (r.name === undefined ? r : { ...r, name: cleanName(r.name) }));
}
