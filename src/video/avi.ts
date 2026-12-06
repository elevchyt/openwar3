// A RIFF AVI DEMUXER — just enough of one to hand a video stream's frames to WebCodecs
// (ui/moviePlayer.ts, docs/campaigns.md "Cinematics").
//
// 1.30.4 moved the campaign movies out of the old `Movies\*.mpq` files (which were AVIs too, of
// MPEG-4 Part 2 under Blizzard's own `BLZ0` fourcc — nothing a browser decodes) into the store as
// `Movies\<name>.avi`: **VP9** video, 800×368 at 24 fps, with the soundtrack moved OUT of the
// container into `Movies\Audio\<name>.mp3` and the words into `Movies\Captions\<name>.srt`
// (ffprobe on IntroX.avi: one stream, `VP90`). A browser decodes VP9 itself (`VideoDecoder`,
// codec `vp09.…`), so all the engine needs is the frames, which is all this file reads:
//
//     RIFF 'AVI '
//       LIST 'hdrl'
//         'avih'                         main header (unused: the stream header says it all)
//         LIST 'strl'                    one per stream
//           'strh'  fccType 'vids'       +20 dwScale, +24 dwRate → frames per second = rate/scale
//           'strf'  BITMAPINFOHEADER     +4 width, +8 height, +16 biCompression ('VP90')
//       LIST 'movi'
//         '00dc' …                       stream 0's frames, in order — one chunk per frame tick
//         (possibly grouped in LIST 'rec ')
//       'idx1'                           an index we do not need: chunk order is frame order
//
// An EMPTY chunk is a dropped frame — it still takes its tick, so the frame after it is not
// early. Chunks are padded to an even length (RIFF's rule), and a chunk id is two digits (the
// stream) and two letters (`dc` compressed video, `db` uncompressed, `wb` audio, `pc` palette).

export interface AviVideo {
  /** The stream's compression fourcc ('VP90', 'BLZ0', 'H264'…), as written. */
  codec: string;
  width: number;
  height: number;
  /** Frames per second (`dwRate / dwScale`). */
  fps: number;
  /** One entry per frame tick, in order. `size` 0 is a dropped frame. */
  frames: Array<{ offset: number; size: number }>;
}

const fourcc = (b: Uint8Array, at: number): string => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

/** Read the FIRST video stream of an AVI file; null when the bytes are not one. */
export function readAvi(bytes: Uint8Array): AviVideo | null {
  if (bytes.length < 12 || fourcc(bytes, 0) !== "RIFF" || fourcc(bytes, 8) !== "AVI ") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at: number): number => view.getUint32(at, true);
  let videoStream = -1;
  let stream = -1; // the strl being read
  let codec = "";
  let width = 0;
  let height = 0;
  let fps = 0;
  const frames: Array<{ offset: number; size: number }> = [];

  // Walk the chunks in [start, end); LISTs are descended into.
  const walk = (start: number, end: number): void => {
    let at = start;
    while (at + 8 <= end) {
      const id = fourcc(bytes, at);
      const size = u32(at + 4);
      const body = at + 8;
      const next = body + size + (size & 1);
      if (body + size > bytes.length) break; // truncated: keep what was read
      if (id === "LIST" || id === "RIFF") {
        const kind = fourcc(bytes, body);
        if (kind === "strl") stream++;
        walk(body + 4, body + size);
      } else if (id === "strh" && size >= 28) {
        if (fourcc(bytes, body) === "vids" && videoStream < 0) {
          videoStream = stream;
          const scale = u32(body + 20);
          const rate = u32(body + 24);
          fps = scale > 0 ? rate / scale : 0;
        }
      } else if (id === "strf" && stream === videoStream && videoStream >= 0 && !codec && size >= 20) {
        width = view.getInt32(body + 4, true);
        height = Math.abs(view.getInt32(body + 8, true));
        codec = fourcc(bytes, body + 16);
      } else if (videoStream >= 0 && /^\d\d(dc|db)$/.test(id) && Number(id.slice(0, 2)) === videoStream) {
        frames.push({ offset: body, size });
      }
      at = next;
    }
  };
  walk(12, bytes.length);
  if (videoStream < 0 || !codec || fps <= 0) return null;
  return { codec, width, height, fps, frames };
}

/** Is this VP9 frame a KEY frame? Read off its uncompressed header (VP9 bitstream spec §6.2):
 *  `frame_marker` (2 bits, = 2), `profile_low_bit`, `profile_high_bit`, a reserved zero for
 *  profile 3, `show_existing_frame`, then `frame_type` (0 = key). A superframe's index sits at
 *  its END, so its first byte is still the first frame's header. */
export function vp9IsKey(frame: Uint8Array): boolean {
  if (!frame.length) return false;
  const b = frame[0];
  if (b >> 6 !== 2) return false;
  const profile = ((b >> 5) & 1) | (((b >> 4) & 1) << 1);
  let bit = 3; // the next bit, counted down from the top of the byte
  if (profile === 3) bit--;
  if ((b >> bit) & 1) return false; // show_existing_frame: a repeat, never a key
  bit--;
  return ((b >> bit) & 1) === 0;
}

/** The WebCodecs codec string for a VP9 stream of this size: profile 0, 8-bit 4:2:0 — what the
 *  movies are (`yuv420p`). The LEVEL only bounds what the decoder must be able to do; 4.0 holds
 *  1080p at 30 fps, comfortably above an 800×368 film. */
export const VP9_CODEC = "vp09.00.40.08";

/** One caption of an `.srt` file: its window in seconds and its text. */
export interface Caption {
  start: number;
  end: number;
  text: string;
}

/** Parse SubRip captions (`Movies\Captions\<name>.srt`): numbered blocks of a
 *  `HH:MM:SS,mmm --> HH:MM:SS,mmm` line and the text under it, a blank line between. */
export function parseSrt(text: string): Caption[] {
  const out: Caption[] = [];
  const time = (s: string): number => {
    const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s);
    return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000 : NaN;
  };
  for (const block of text.replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    const lines = block.split("\n").map((l) => l.trimEnd());
    const at = lines.findIndex((l) => l.includes("-->"));
    if (at < 0) continue;
    const [a, b] = lines[at].split("-->");
    const start = time(a);
    const end = time(b);
    const words = lines.slice(at + 1).map((l) => l.trim()).filter(Boolean).join("\n");
    if (Number.isFinite(start) && Number.isFinite(end) && words) out.push({ start, end, text: words });
  }
  return out;
}
