// The encoding of the game's text: UTF-8, with or without a BOM.
//
// Measured over every .txt / .fdf / .slk / .j in two installs — the enUS 1.30.4 store and a deDE
// 1.27b's archives: all that hold anything past ASCII are valid UTF-8 (77 .txt and 11 .fdf of the
// German ones), except files the GAME never reads (the Mac editor's strings, the licence, one
// chat-icon index). The readers used to take these files as one byte per character, which an
// English install cannot show — its tables are ASCII — and a German one showed on every screen:
// "Verbündete" came out as "VerbÃ¼ndete".
//
// What may NOT be UTF-8 is text a person wrote with an ordinary editor: a CustomKeys.txt, an old
// map's imported table or script. Those keep the windows-1252 reading, and per LINE, so one such
// line in a UTF-8 file does not turn the rest of the file into mojibake.

const strict = new TextDecoder("utf-8", { fatal: true });
const ansi = new TextDecoder("windows-1252");
const encoder = new TextEncoder();

/** A game text file's bytes as text (the BOM, if it has one, is dropped). */
export function decodeGameText(data: Uint8Array | ArrayBuffer): string {
  try {
    return strict.decode(data);
  } catch {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    let out = "";
    for (let start = 0; start < bytes.length; ) {
      const nl = bytes.indexOf(0x0a, start);
      const end = nl < 0 ? bytes.length : nl + 1;
      const line = bytes.subarray(start, end);
      try {
        out += strict.decode(line);
      } catch {
        out += ansi.decode(line);
      }
      start = end;
    }
    return out;
  }
}

/** Text as the game reads it back. */
export function encodeGameText(text: string): Uint8Array {
  return encoder.encode(text);
}
