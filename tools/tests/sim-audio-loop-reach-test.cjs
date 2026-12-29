// How far a LOOPING spell sound carries (SoundBoard.setPathLoop): Siphon Mana's hum, Life Drain's.
//
// Reported as "I could hear my ally's Siphon Mana from very far away". Every one-shot is dropped past
// its row's DistanceCutoff; a loop was given none at all, and a loudness that fell off so slowly it
// was heard across the map. Their rows (UI\\SoundInfo\\AbilitySounds.slk, SiphonManaLoop and
// DrainLoop alike) say MinDistance 600, MaxDistance 100000, DistanceCutoff 2000.
//
// A loop goes on while the camera and the channeller move, so its reach is asked again as they do.
// And there is one copy of a file in the air: it must not stay with a drain nobody can hear while
// another runs beside the listener.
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
    this.next = next;
    return next;
  }
}
class Gain extends Node {
  constructor() {
    super();
    const g = { value: 1, setValueAtTime(v) { g.value = v; }, cancelScheduledValues() {}, linearRampToValueAtTime(v) { g.value = v; } }; // a ramp is taken as done
    this.gain = g;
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
    if (!this.live) throw new Error("not started / already stopped");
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

/** Files currently sounding, sorted (a set, since the rule says at most one copy each). */
const sounding = () => started.filter((s) => s.live).map((s) => s.buffer.path).sort();
/** Let the decode promises + onended callbacks settle. */
const settle = () => new Promise((r) => setImmediate(() => setImmediate(r)));


const ROWS = `
[SiphonManaLoop]
FileNames=SiphonManaLoop.wav
DirectoryBase=Abilities\\
Volume=127
Pitch=1
Channel=5
Flags=WANT3D,LOOPING
MinDistance=600
MaxDistance=100000
DistanceCutoff=2000
`;
const vfs = {
  rawBytes: (p) => (p === "UI\\SoundInfo\\AbilitySounds.slk" ? Uint8Array.from([...ROWS.replace(/\r?\n/g, "\r\n")].map((c) => c.charCodeAt(0))) : undefined),
  read: async (p) => new TextEncoder().encode(p),
  exists: () => true,
  list: () => [],
};
const { SoundBoard } = require(join(REPO, ".sim-build", "src", "audio", "sounds.js"));

const look = (b, x) => b.setListener([x, 0, 0], [x, 0, 1000]);
function board() {
  started.length = 0;
  const b = new SoundBoard(vfs);
  look(b, 0);
  return [b, b.abilityLoopPath("SiphonManaLoop")];
}
/** How many copies are running, and whether any of them is loud enough to hear. */
const live = () => started.filter((s) => s.live);
const loud = () => live().some((s) => s.next.gain.value > 0);
const at = (x) => ({ x, y: 0 });

(async () => {
  {
    const [b, path] = board();
    check("the loop is found by its row", path, "Abilities\\SiphonManaLoop.wav");
    b.setPathLoop("near", path, true, at(500));
    await settle();
    check("a drain beside the listener hums", loud(), true);
    look(b, 6000);
    check("…and not once the camera is across the map", loud(), false);
    look(b, 1500);
    check("…and does again when it comes back", loud(), true);
    b.movePathLoop("near", at(9000));
    check("one that is carried off falls silent", loud(), false);
    b.setPathLoop("near", path, false);
    await settle();
    check("…and ends with its spell", live().length, 0);
  }
  {
    const [b, path] = board();
    b.setPathLoop("far", path, true, at(8000));
    await settle();
    check("an ally's drain across the map is not heard", loud(), false);
    b.setPathLoop("near", path, true, at(300));
    await settle();
    check("one beside the listener is, though the far one had the file first", loud(), true);
    check("…on the one copy there is", live().length, 1);
    b.setPathLoop("near", path, false);
    await settle();
    check("when that ends the far one is still silent", loud(), false);
    look(b, 8000);
    await settle();
    check("…and is heard by going there", loud(), true);
    b.setPathLoop("far", path, false);
    await settle();
    check("nothing is left running", live().length, 0);
  }
  {
    const [b, path] = board();
    b.setPathLoop("far", path, true, at(8000));
    b.setPathLoop("near", path, true, at(300)); // the file is still being decoded
    await settle();
    check("taken over while the file is still loading, it plays at the near one", [live().length, loud()], [1, true]);
    b.setPathLoop("far", path, false);
    await settle();
    check("…and the far one's end does not stop it", loud(), true);
    b.setPathLoop("near", path, false);
    await settle();
    check("…only its own does", live().length, 0);
  }
  {
    // Reported as "looping spells (like siphon mana and life drain) are too loud": the hum was
    // played outside the volume groups, so the Sound slider did nothing to it.
    const SPELLS = 3; // common.j SOUND_VOLUMEGROUP_SPELLS
    const [b, path] = board();
    const level = () => Math.round(live()[0].next.gain.value * 100) / 100;
    b.setUserVolumes({ [SPELLS]: 0.5 }, 1, 1);
    b.setPathLoop("near", path, true, at(300), 0.6);
    await settle();
    check("a loop starts at the player's sound volume", level(), 0.3);
    b.setUserVolumes({ [SPELLS]: 0.25 }, 1, 1);
    check("…and follows it while it plays", level(), 0.15);
    look(b, 6000);
    check("out of earshot it is silent", loud(), false);
    b.setUserVolumes({ [SPELLS]: 0.5 }, 1, 1);
    check("…and a slider does not bring it back", loud(), false);
    look(b, 0);
    check("…coming back does, at the volume set since", level(), 0.3);
    b.setVolumeGroup(SPELLS, 0);
    check("a script that turns the spells off turns it off too", loud(), false);
    b.setPathLoop("near", path, false);
    await settle();
  }
  console.log(failed ? `\n${failed} check(s) failed` : "\na loop carries as far as its row says");
  process.exit(failed ? 1 : 0);
})();
