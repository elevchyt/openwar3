// Headless check of the map's MUSIC: the playlist a campaign asks for is found, and it waits for the
// theme that opens the chapter.
//
// Nearly every chapter's intro is these three lines (RoC Human01's `Trig_Intro_Cinematic_Actions`):
//
//     call ClearMapMusicBJ(  )
//     call PlayThematicMusicBJ( "Sound\\Music\\mp3Music\\Comradeship.mp3" )
//     call SetMapMusicIndexedBJ( "music", 0 )
//
// and UI\war3skins.txt spells the key `Music_V0` / `Music_V1`. Looked up by its exact letters the
// playlist was not found, `ClearMapMusic` had dropped the one main() cued, and the chapter was silent
// from the end of its intro. Found, it must not take the channel from a theme still being decoded.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

// ---- a fake Web Audio context that remembers what actually played ------------------

const started = []; // every source ever started, in order
class Node {
  connect(next) {
    return next;
  }
}
class Gain extends Node {
  constructor() {
    super();
    this.gain = { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} };
  }
}
class Panner extends Node {
  constructor() {
    super();
    for (const p of ["positionX", "positionY", "positionZ", "orientationX", "orientationY", "orientationZ"]) this[p] = { value: 0 };
  }
}
class Source extends Node {
  constructor() {
    super();
    this.buffer = null;
    this.loop = false;
    this.playbackRate = { value: 1 };
    this.onended = null;
    this.live = false;
  }
  start() {
    this.live = true;
    started.push(this);
  }
  stop() {
    if (!this.live) return;
    this.live = false;
    setImmediate(() => this.onended && this.onended());
  }
}
class Ctx {
  constructor() {
    this.state = "running";
    this.currentTime = 0;
    this.destination = new Node();
    this.listener = {};
    for (const p of ["positionX", "positionY", "positionZ", "forwardX", "forwardY", "forwardZ", "upX", "upY", "upZ"]) this.listener[p] = { value: 0 };
  }
  createGain() {
    return new Gain();
  }
  createPanner() {
    return new Panner();
  }
  createBufferSource() {
    return new Source();
  }
  // The "decoded" buffer carries its own path, so the test can name what is playing.
  async decodeAudioData(ab) {
    return { duration: 1, path: new TextDecoder().decode(ab) };
  }
  async resume() {}
}
global.window = { AudioContext: Ctx };

const sounding = () => started.filter((s) => s.live).map((s) => s.buffer.path.replace(/^.*\\/, "")).sort();
const settle = () => new Promise((r) => setImmediate(() => setImmediate(() => setImmediate(r))));

const DIR = "Sound\\Music\\mp3Music\\";
const files = new Map([["UI\\war3skins.txt", `[Human]
Music_V0=${DIR}Human1.mp3;${DIR}Human2.mp3
Music_V1=${DIR}HumanX1.mp3;${DIR}Human2.mp3
[Default]
Music_V1=${DIR}Human3.mp3
`]]);
for (const n of ["Human1", "Human2", "Human3", "HumanX1", "Comradeship", "DarkAgents"]) files.set(`${DIR}${n}.mp3`, `${DIR}${n}.mp3`);
const bytes = (p) => (files.has(p) ? new TextEncoder().encode(files.get(p)) : null);
const vfs = { label: "test", exists: (p) => files.has(p), rawBytes: bytes, read: async (p) => bytes(p), list: () => [...files.keys()] };

const { SoundBoard } = require(join(REPO, ".sim-build", "src", "audio", "sounds.js"));
const COMRADES = `${DIR}Comradeship.mp3`;
function board() {
  for (const s of started) { s.onended = null; s.live = false; }
  started.length = 0;
  const b = new SoundBoard(vfs);
  b.musicSkin = "Human";
  return b;
}

(async () => {
  let b = board();
  b.setMapMusic("music", false, 1);
  await settle();
  check("\"music\" is the file's Music, in the player's own race", sounding(), ["Human2.mp3"]);

  // The chapter: main() cues the race playlist, then the intro.
  const intro = async () => {
    b = board();
    b.setMapMusic("Music", false, 0);
    await settle();
    b.clearMapMusic();
    b.playThematicMusic(COMRADES);
    b.setMapMusic("music", false, 0);
  };
  await intro();
  await settle();
  check("the intro's theme plays, alone", sounding(), ["Comradeship.mp3"]);
  b.endThematicMusic(); // the player skips the cinematic
  await settle();
  check("…and when it is ended the chapter has its music", sounding().includes("HumanX1.mp3"), true);

  await intro();
  await settle();
  started.find((s) => s.live).stop(); // the theme runs out by itself
  await settle();
  await settle();
  check("…as it has when the theme runs out", sounding(), ["HumanX1.mp3"]);

  await intro();
  b.endThematicMusic(); // skipped before the theme had even been decoded
  await settle();
  check("a theme ended while it was still decoding never starts", sounding(), ["HumanX1.mp3"]);

  // All of it behind a loading screen, which is where a chapter cues its first theme.
  b = board();
  b.setLoadingGate(true);
  b.clearMapMusic();
  b.playThematicMusic(COMRADES);
  b.setMapMusic("music", false, 0);
  await settle();
  check("nothing plays behind the loading screen", sounding(), []);
  b.setLoadingGate(false);
  await settle();
  check("…and the theme comes first when it lifts", sounding(), ["Comradeship.mp3"]);

  console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
  process.exit(failed ? 1 : 0);
})();
