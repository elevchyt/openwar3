// The campaign MOVIES' container and captions (src/video/avi.ts, docs/campaigns.md "Cinematics"),
// against the install's own `Movies\IntroX.avi` and `Movies\Captions\IntroX.srt`.
//
// 1.30.4's movies are VP9 in a RIFF AVI with the soundtrack moved out to an mp3; WebCodecs does
// the decoding (ui/moviePlayer.ts), so what is pinned here is what it is FED: the right stream,
// size and rate, every frame tick in order (dropped frames included), the first frame a key
// frame, and the captions' windows. Skipped without the install (`data: true`).
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { readAvi, vp9IsKey, parseSrt } = require(join(REPO, ".sim-build", "src", "video", "avi.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

console.log("the parsers on their own");
check("not an AVI is null", readAvi(new Uint8Array(16)), null);
check("a VP9 key frame header (marker 2, profile 0, shown, type 0)", vp9IsKey(new Uint8Array([0x82])), true);
check("…an inter frame (type 1)", vp9IsKey(new Uint8Array([0x86])), false);
check("…a show-existing repeat is not a key", vp9IsKey(new Uint8Array([0x88])), false);
check("SRT: two blocks, CRLF, a two-line caption",
  parseSrt("1\r\n00:00:01,500 --> 00:00:03,000\r\nStill I am hunted.\r\n\r\n2\r\n00:01:02,250 --> 00:01:04,000\r\nOne\r\nTwo\r\n"),
  [{ start: 1.5, end: 3, text: "Still I am hunted." }, { start: 62.25, end: 64, text: "One\nTwo" }]);

(async () => {
  const wc3 = join(REPO, "Warcraft III");
  if (!fs.existsSync(join(wc3, "Data"))) {
    console.log("  skip  the install's movies (no `Warcraft III/` here)");
  } else {
    const { openInstall } = require("../install.cjs");
    const { vfs } = await openInstall(wc3);
    const bytes = await vfs.read("Movies\\IntroX.avi");
    if (!bytes) {
      console.log("  skip  this install has no Movies\\IntroX.avi (an MPQ-era install keeps BLZ0 movies in Movies\\*.mpq)");
    } else {
      console.log("\nMovies\\IntroX.avi");
      const avi = readAvi(new Uint8Array(bytes));
      check("one VP9 video stream, 800×368 at 24 fps", [avi.codec, avi.width, avi.height, avi.fps], ["VP90", 800, 368, 24]);
      // ffprobe: 00:03:08.88 — 4533 ticks of 1/24 s.
      check("every frame tick of its 3:08.88", Math.round((avi.frames.length / avi.fps) * 100) / 100, 188.88);
      const first = avi.frames.find((f) => f.size > 0);
      check("the first frame is a key frame", vp9IsKey(new Uint8Array(bytes.buffer, bytes.byteOffset + first.offset, first.size)), true);
      check("frames are in file order", avi.frames.every((f, i) => i === 0 || f.offset > avi.frames[i - 1].offset), true);
      check("…and inside the file", avi.frames.every((f) => f.offset + f.size <= bytes.length), true);
      const srt = await vfs.read("Movies\\Captions\\IntroX.srt");
      const caps = parseSrt(new TextDecoder().decode(srt));
      check("its ten captions parse, in order, inside the film", caps.length === 10 && caps.every((c, i) => c.end > c.start && c.end <= 189 && (i === 0 || c.start >= caps[i - 1].start)), true);
      check("…and one of them is the line it should be", caps.some((c) => c.text === "Still I am hunted." && Math.abs(c.start - 28.2) < 0.01), true);
      check("the soundtrack is beside it", !!(await vfs.read("Movies\\Audio\\IntroX.mp3")), true);
    }
  }
  if (failed) {
    console.log(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log("\nall movie-container checks passed");
})();
