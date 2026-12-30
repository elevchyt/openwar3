// How long a sound FILE lasts, read off its header alone: for a board nobody hears
// (docs/rules-thread.md), which has no AudioContext to decode one with.

const text = (b: Uint8Array, at: number): string => String.fromCharCode(...b.subarray(at, at + 4));

/** Seconds, or 0 for a file this cannot read. */
export function soundLength(b: Uint8Array): number {
  if (b.length < 12) return 0;
  const head = text(b, 0);
  return head === "RIFF" ? wavLength(b) : head === "fLaC" ? flacLength(b) : mp3Length(b);
}

/** FLAC (a mod's): STREAMINFO is always the first block, with 20 bits of rate and 36 of samples. */
function flacLength(b: Uint8Array): number {
  if (b.length < 26) return 0;
  const rate = (b[18] << 12) | (b[19] << 4) | (b[20] >> 4);
  const samples = (b[21] & 15) * 2 ** 32 + (((b[22] << 24) | (b[23] << 16) | (b[24] << 8) | b[25]) >>> 0);
  return rate ? samples / rate : 0;
}

/** RIFF: the data chunk over the format's own bytes per second, whatever the codec. */
function wavLength(b: Uint8Array): number {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let rate = 0;
  for (let at = 12; at + 8 <= b.length; ) {
    const size = v.getUint32(at + 4, true);
    if (text(b, at) === "fmt " && at + 20 <= b.length) rate = v.getUint32(at + 16, true);
    else if (text(b, at) === "data") return rate ? Math.min(size, b.length - at - 8) / rate : 0;
    at += 8 + size + (size & 1);
  }
  return 0;
}

/** Layer III, by bitrate index: MPEG-1, then MPEG-2 and 2.5. */
const KBPS = [
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
];
const HZ = [44100, 48000, 32000];

/** MP3: every frame walked, since a file may change its bitrate as it goes. */
function mp3Length(b: Uint8Array): number {
  let at = 0;
  if (text(b, 0).startsWith("ID3")) at = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]);
  let seconds = 0;
  while (at + 4 <= b.length) {
    const version = (b[at + 1] >> 3) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = 2.5
    const kbps = KBPS[version === 3 ? 0 : 1][b[at + 2] >> 4];
    const hz = HZ[(b[at + 2] >> 2) & 3] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    if (b[at] !== 0xff || (b[at + 1] & 0xe6) !== 0xe2 || version === 1 || !kbps || !hz) {
      at++; // not the head of a frame: a tag, or padding
      continue;
    }
    const samples = version === 3 ? 1152 : 576;
    seconds += samples / hz;
    at += Math.floor((samples / 8) * ((kbps * 1000) / hz)) + ((b[at + 2] >> 1) & 1);
  }
  return seconds;
}
