// The replay's SETUP: who played, on which map, in which slots, with which seed (README.md).
//
// "w3g_format.txt" §4 (blue & nagger). Checked byte for byte against a 1.30.4 replay: the host
// record, the encoded settings string, the three counts, and a 25-byte start record of two
// 9-byte slots. The Reforged additions (the 0x39 metadata records) are from the community's
// later notes, corrected against W3Champions replays (Reforged, version 10039): see `readMeta`.
import { ByteReader, W3gError } from "./reader";

export interface W3gPlayer {
  id: number;
  name: string;
  host: boolean;
}

/** One lobby slot, as the start record writes it (w3g_format.txt §4.11). */
export interface W3gSlot {
  /** 0 for a computer or an empty slot. */
  playerId: number;
  /** 0 empty, 1 closed, 2 used. */
  status: number;
  computer: boolean;
  team: number;
  /** 0–11 red…brown (0–23 from 1.29); observers and referees wear 12 (24). */
  color: number;
  /** The raw flags: 0x01 human, 0x02 orc, 0x04 night elf, 0x08 undead, 0x20 random, 0x40 fixed. */
  raceFlags: number;
  race: "human" | "orc" | "nightelf" | "undead" | "random" | "";
  /** 0 easy, 1 normal, 2 insane — a computer's. */
  aiStrength: number;
  handicap: number;
}

export interface W3gSettings {
  /** 0 slow, 1 normal, 2 fast. */
  speed: number;
  /** The four raw settings bytes (visibility, observers, teams, hero and race options). */
  flags: [number, number, number, number];
  /** 0 none, 2 on defeat, 3 full, 4 referees (bits 4–5 of the second byte, then bit 6 of the fourth). */
  observers: number;
  fixedTeams: boolean;
  randomHero: boolean;
  randomRaces: boolean;
  mapChecksum: number;
  /** The map as the lobby named it: `Maps\FrozenThrone\(2)EchoIsles.w3x`. */
  mapPath: string;
  creator: string;
}

/** A Reforged 0x38 metadata record's player entry (subtype 3). */
export interface W3gPlayerMeta {
  playerId: number;
  battleTag: string;
  clan: string;
  portrait: string;
  team: number;
}

export interface W3gSetup {
  players: W3gPlayer[];
  gameName: string;
  settings: W3gSettings;
  /** The slot COUNT the lobby record names (24 on 1.29+), not the number of people. */
  playerCount: number;
  gameType: number;
  languageId: number;
  slots: W3gSlot[];
  randomSeed: number;
  /** 0 team and race selectable, 1 team not, 3 neither, 4 random races, 0xcc automatch. */
  selectMode: number;
  startSpots: number;
  meta: W3gPlayerMeta[];
  /** Raw 0x38 records we did not decode: [subtype, byte length]. */
  metaOther: Array<[number, number]>;
}

function playerRecord(r: ByteReader, host: boolean): W3gPlayer {
  const id = r.u8();
  const name = r.cstring();
  // 1 byte for a custom game, 8 for a ladder one (runtime and race) — and 2 in the single-
  // player replay 1.30.4 writes, so it is skipped by its own length, whatever that is.
  r.skip(r.u8());
  return { id, name, host };
}

/**
 * The settings, map and creator are ONE string, written so that it holds no zero byte: every
 * eighth byte is a mask, and each of the seven after it was stored +1 unless its mask bit is
 * set (w3g_format.txt §4.3).
 */
export function decodeSettings(encoded: Uint8Array): Uint8Array {
  const out = new Uint8Array(encoded.length);
  let n = 0;
  let mask = 0;
  for (let i = 0; i < encoded.length; i++) {
    if (i % 8 === 0) mask = encoded[i];
    else out[n++] = (mask & (1 << (i % 8))) !== 0 ? encoded[i] : encoded[i] - 1;
  }
  return out.subarray(0, n);
}

function readSettings(encoded: Uint8Array): W3gSettings {
  const r = new ByteReader(decodeSettings(encoded));
  const flags: [number, number, number, number] = [r.u8(), r.u8(), r.u8(), r.u8()];
  r.skip(5);
  const mapChecksum = r.u32();
  const mapPath = r.cstring();
  const creator = r.cstring();
  return {
    speed: flags[0] & 3,
    flags,
    observers: (flags[3] & 0x40) !== 0 ? 4 : (flags[1] >> 4) & 3,
    fixedTeams: (flags[2] & 0x06) !== 0,
    randomHero: (flags[3] & 0x02) !== 0,
    randomRaces: (flags[3] & 0x04) !== 0,
    mapChecksum,
    mapPath,
    creator,
  };
}

function raceOf(flags: number): W3gSlot["race"] {
  if (flags & 0x20) return "random";
  if (flags & 0x01) return "human";
  if (flags & 0x02) return "orc";
  if (flags & 0x04) return "nightelf";
  if (flags & 0x08) return "undead";
  return "";
}

/** A minimal protobuf walk: every (field, wire type, value) of one message. */
function* protoFields(bytes: Uint8Array): Generator<[number, number | Uint8Array]> {
  let p = 0;
  const varint = (): number => {
    let v = 0;
    let shift = 0;
    for (;;) {
      if (p >= bytes.length) throw new W3gError("a metadata varint runs off the end");
      const b = bytes[p++];
      v += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return v;
      shift += 7;
    }
  };
  while (p < bytes.length) {
    const key = varint();
    const field = Math.floor(key / 8);
    const wire = key & 7;
    if (wire === 0) yield [field, varint()];
    else if (wire === 2) {
      const len = varint();
      if (p + len > bytes.length) throw new W3gError("a metadata field runs off the end");
      yield [field, bytes.subarray(p, p + len)];
      p += len;
    } else if (wire === 5) p += 4;
    else if (wire === 1) p += 8;
    else throw new W3gError(`metadata wire type ${wire}`);
  }
}

/**
 * Reforged (1.32+) writes records between the player list and the start record:
 * `[0x38][subtype:u8][length:u32][protobuf]`. Read off W3Champions replays: subtype 3 is one
 * player (field 1 its id, 2 its BattleTag, 3 its clan, 4 its portrait — `p042`), subtype 4 is
 * a bare player id and subtype 5 an id and a flag, neither named. Some community notes give
 * the id as 0x39, which no replay read here has used; both are accepted. A record that does not
 * decode is kept by its length in `metaOther` and skipped.
 */
function readMeta(r: ByteReader, setup: W3gSetup): void {
  while (!r.eof && (r.peek() === 0x38 || r.peek() === 0x39)) {
    r.skip(1);
    const subtype = r.u8();
    const body = r.take(r.u32());
    if (subtype !== 3) {
      setup.metaOther.push([subtype, body.length]);
      continue;
    }
    try {
      const text = new TextDecoder("utf-8");
      const m: W3gPlayerMeta = { playerId: 0, battleTag: "", clan: "", portrait: "", team: 0 };
      for (const [field, value] of protoFields(body)) {
        if (typeof value === "number") {
          if (field === 1) m.playerId = value;
          else if (field === 5) m.team = value;
        } else if (field === 2) m.battleTag = text.decode(value);
        else if (field === 3) m.clan = text.decode(value);
        else if (field === 4) m.portrait = text.decode(value);
      }
      setup.meta.push(m);
    } catch {
      setup.metaOther.push([subtype, body.length]);
    }
  }
}

export function readSetup(r: ByteReader): W3gSetup {
  r.skip(4); // 0x00000110 in every replay seen
  if (r.u8() !== 0) throw new W3gError("the host's player record is missing", r.pos - 1);
  const players = [playerRecord(r, true)];
  const gameName = r.cstring();
  r.cstring(); // the lobby's password — always empty
  const settings = readSettings(r.cbytes());
  const setup: W3gSetup = {
    players,
    gameName,
    settings,
    playerCount: r.u32(),
    gameType: r.u32(),
    languageId: r.u32(),
    slots: [],
    randomSeed: 0,
    selectMode: 0,
    startSpots: 0,
    meta: [],
    metaOther: [],
  };
  // Everybody who joined: `[0x16][player record][u32 0]`.
  while (!r.eof && r.peek() === 0x16) {
    r.skip(1);
    players.push(playerRecord(r, false));
    r.skip(4);
  }
  readMeta(r, setup);
  // The start record: `[0x19][u16 bytes following][u8 slots][slot records][seed][mode][spots]`.
  if (r.u8() !== 0x19) throw new W3gError("the game start record is missing", r.pos - 1);
  const following = r.u16();
  const end = r.pos + following;
  const count = r.u8();
  // A slot record grew over the years (7 bytes, then AI strength in 1.03, then handicap in
  // 1.07), so its size is read off the record's own length rather than off the version.
  const size = count > 0 ? (following - 7) / count : 0;
  if (count > 0 && (!Number.isInteger(size) || size < 7)) throw new W3gError(`${count} slots do not fit a ${following}-byte start record`, r.pos);
  for (let i = 0; i < count; i++) {
    const at = r.pos;
    const playerId = r.u8();
    r.skip(1); // map download percent
    const status = r.u8();
    const computer = r.u8() === 1;
    const team = r.u8();
    const color = r.u8();
    const raceFlags = r.u8();
    const aiStrength = size >= 8 ? r.u8() : 1;
    const handicap = size >= 9 ? r.u8() : 100;
    r.pos = at + size;
    setup.slots.push({ playerId, status, computer, team, color, raceFlags, race: raceOf(raceFlags), aiStrength, handicap });
  }
  setup.randomSeed = r.u32();
  setup.selectMode = r.u8();
  setup.startSpots = r.u8();
  if (r.pos !== end) throw new W3gError(`the start record says it ends at ${end} and we read to ${r.pos}`, r.pos);
  return setup;
}
