// The replay DATA: the records after the setup — time slots, chat, leavers (README.md).
//
// "w3g_format.txt" §5 (blue & nagger). Checked against a 1.30.4 replay: 0x1A/0x1B/0x1C start
// records, 0x1F time slots of 100 ms each followed by a 0x22 checksum.
//
// A TIME SLOT is the unit of the file: `[0x1F][u16 bytes][u16 ms elapsed][command blocks]`,
// a command block being `[player:u8][u16 bytes][actions]`. The game writes one per network
// tick whether anybody did anything or not, and that increment is the only clock there is.
import { readActions, type W3gAction } from "./actions";
import { ByteReader, W3gError } from "./reader";

export interface W3gCommandBlock {
  /** Game time when the slot BEGAN, in milliseconds from the start. */
  ms: number;
  player: number;
  actions: W3gAction[];
}

export interface W3gChat {
  ms: number;
  player: number;
  /** 0 all, 1 allies, 2 observers, 3+ a private line to slot (mode − 3); -1 for a lobby line. */
  mode: number;
  text: string;
}

export interface W3gLeave {
  ms: number;
  player: number;
  reason: number;
  result: number;
}

export interface W3gStream {
  commands: W3gCommandBlock[];
  chat: W3gChat[];
  leaves: W3gLeave[];
  /** The sum of every time slot — the match's length by its own clock. */
  lengthMs: number;
  slots: number;
  /** A record id with no layout here: the parse STOPPED at it, and everything after is lost. */
  stoppedAt?: { id: number; at: number; ms: number };
}

export function readStream(r: ByteReader, version: number): W3gStream {
  const out: W3gStream = { commands: [], chat: [], leaves: [], lengthMs: 0, slots: 0 };
  let ms = 0;
  while (!r.eof) {
    const at = r.pos;
    const id = r.u8();
    try {
      switch (id) {
        case 0x00:
          // The last block is padded with zeros to its 8 K.
          r.pos = r.length;
          break;
        case 0x17: {
          const reason = r.u32();
          const player = r.u8();
          const result = r.u32();
          r.skip(4);
          out.leaves.push({ ms, player, reason, result });
          break;
        }
        case 0x1a: // first, second and third start record
        case 0x1b:
        case 0x1c:
          r.skip(4);
          break;
        case 0x1e: // the pre-1.02 time slot, same layout
        case 0x1f: {
          const end = r.u16() + r.pos;
          const elapsed = r.u16();
          while (r.pos < end) {
            const player = r.u8();
            const actions = readActions(r.take(r.u16()), version);
            out.commands.push({ ms, player, actions });
          }
          if (r.pos !== end) throw new W3gError("a command block runs past its time slot", at);
          ms += elapsed;
          out.slots++;
          break;
        }
        case 0x20: {
          const player = r.u8();
          const end = r.u16() + r.pos;
          const flags = r.u8();
          // 0x10 is a line typed in the lobby (no mode word), 0x20 one typed in the match.
          const mode = flags === 0x20 ? r.u32() : -1;
          const text = r.cstring();
          r.pos = end;
          out.chat.push({ ms, player, mode, text });
          break;
        }
        case 0x22: // the checksum that follows a time slot: a length, then that many bytes
          r.skip(r.u8());
          break;
        case 0x23:
          r.skip(10);
          break;
        case 0x2f: // the countdown to a forced end
          r.skip(8);
          break;
        default:
          out.stoppedAt = { id, at, ms };
          out.lengthMs = ms;
          return out;
      }
    } catch (e) {
      if (!(e instanceof W3gError)) throw e;
      out.stoppedAt = { id, at, ms };
      break;
    }
  }
  out.lengthMs = ms;
  return out;
}
