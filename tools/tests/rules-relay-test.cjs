// What a map's script does to the screen, carried from the rules thread to the page
// (docs/rules-thread.md "A custom map's screen", src/rules/screenRelay.ts).
//
// Two tables of hooks stand in for the two ends: whatever the script calls on the thread's has to
// come out of the page's, once, in order, and about the same thing.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const { readFileSync } = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { SCREEN_HOOKS, RULES_HOOKS, ScreenRecorder, ScreenPlayer } = B("rules", "screenRelay.js");
const { soundLength } = B("audio", "soundLength.js");

let failed = 0;
function check(what, got, want = true) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
}

// --- EVERY HOOK IS SPOKEN FOR ------------------------------------------------------------------
// A hook that acts and is in neither list is one the player never sees: it runs on the thread, on a
// screen nobody has.
{
  const src = readFileSync(join(REPO, "src", "jass", "runtime.ts"), "utf8");
  const at = src.indexOf("{", src.indexOf("export interface EngineHooks"));
  let depth = 0, end = at;
  do depth += { "{": 1, "}": -1 }[src[end++]] ?? 0; while (depth);
  const body = src.slice(at + 1, end - 1).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const hooks = [];
  depth = 0;
  for (const line of body.split("\n")) {
    const name = depth === 0 && line.match(/^\s*(\w+)\??\s*[(:]/)?.[1];
    if (name) hooks.push(name);
    for (const c of line) depth += "({[".includes(c) ? 1 : ")}]".includes(c) ? -1 : 0;
  }
  const named = new Set([...Object.keys(SCREEN_HOOKS), ...RULES_HOOKS]);
  check("the hooks were found", hooks.length > 350);
  check("no name is of a hook that is gone", [...named].filter((n) => !hooks.includes(n)), []);
  check("no hook is in both lists", Object.keys(SCREEN_HOOKS).filter((n) => RULES_HOOKS.has(n)), []);
  // What acts says so in its name; an order is the world's, and the rest are questions.
  const acts = /^(set|add|create|destroy|remove|play|stop|clear|show|hide|enable|disable|reset|apply|kill|pause|suspend|change|display|move|unit(Add|Remove|Drop|Use|Make|Hide|Disable))[A-Z]/;
  check("no hook that acts is in neither", hooks.filter((n) => acts.test(n) && !named.has(n)), []);
}

// --- TWO ENDS ------------------------------------------------------------------------------------
function ends() {
  const units = new Map([[1, { id: 1 }]]);
  const seen = [];
  let next = 100;
  const theirs = { made: 10 };
  const theirHooks = {
    addSpecialEffect: () => theirs.made++, addSpecialEffectTarget: () => -1, destroyEffect: () => {}, setSpecialEffectScale: () => {},
    createDestructable: () => 5000, setUnitScale: () => {}, setUnitAnimation: () => {}, applyCamera: () => {},
    setCinematicScene: () => { theirs.scene = true; }, playSound: (s) => { s.playing = true; }, createUnit: () => 7, getUnitX: () => 3,
  };
  const pageHooks = {};
  for (const name of Object.keys(theirHooks)) {
    pageHooks[name] = (...args) => (seen.push([name, ...structuredClone(args)]), SCREEN_HOOKS[name]?.makes ? next++ : undefined);
  }
  const tables = [];
  const rt = { textTags: [], quests: [], questsRevision: 0, questFlashes: 0, trackables: new Map(), nativeTable: () => rt.trackables };
  const rec = new ScreenRecorder((d) => [d + 1, d + 2]);
  const hooks = rec.wrap(theirHooks);
  let link = null;
  const page = new ScreenPlayer({
    hooks: () => pageHooks, units: () => units, table: (n, t) => tables.push([n, t]),
    linked: (l, body) => { link = l; return body(); },
  });
  const send = (dt = 0.05) => {
    const batch = rec.take(rt, [], units);
    if (batch) page.take(...structuredClone(batch));
    page.play(dt);
    return seen.splice(0);
  };
  return { units, seen, theirs, rt, rec, hooks, page, tables, send, link: () => link };
}

{
  const e = ends();
  e.hooks.addSpecialEffect("main.mdl", 0, 0);
  e.rec.begin(e.rt);
  check("main() runs at both ends, so nothing of it is sent", e.send(), []);
  check("a question is asked and not sent", [e.hooks.getUnitX(1), e.send()], [3, []]);
  check("the world's own is done there and not sent", [e.hooks.createUnit(), e.send()], [7, []]);
  e.hooks.setCinematicScene("Jaina");
  check("a page's own is not done there", [e.theirs.scene ?? false, e.send()], [false, [["setCinematicScene", "Jaina"]]]);
  const sound = { file: "a.wav" };
  e.hooks.playSound(sound);
  check("arguments go as they were given", [sound.playing, e.send()], [true, [["playSound", { file: "a.wav" }]]]);
}

{ // the two ends count what they make apart, and speak of it by their own numbers
  const e = ends();
  e.rec.begin(e.rt);
  const a = e.hooks.addSpecialEffect("a.mdl", 0, 0), b = e.hooks.addSpecialEffect("b.mdl", 0, 0);
  e.hooks.setSpecialEffectScale(b, 2);
  check("an effect is the same one over here", e.send().at(-1), ["setSpecialEffectScale", 101, 2]);
  e.hooks.destroyEffect(a);
  check("…and it ends", e.send(), [["destroyEffect", 100]]);
  check("…and only it is forgotten", [e.page.idOf("effect", a), e.page.idOf("effect", b)], [a, 101]);
  e.hooks.addSpecialEffectTarget("c.mdl", 9);
  check("one that never came to be is not made here", e.send(), []);
  e.hooks.createDestructable("ATtr", 0, 0);
  e.send();
  check("a destructible is numbered as the world has it", e.link(), [5001, 5002]);
}

{ // a clash: the page's number for one is the thread's for another
  const e = ends();
  e.rec.begin(e.rt);
  e.theirs.made = 99;
  const a = e.hooks.addSpecialEffect("a.mdl"), b = e.hooks.addSpecialEffect("b.mdl"); // 99 → 100, 100 → 101
  e.hooks.destroyEffect(a);
  e.send();
  e.hooks.setSpecialEffectScale(b, 3);
  check("ending one leaves the other its number", e.send(), [["setSpecialEffectScale", 101, 3]]);
}

{ // a unit out of sight has no body here, and a new one when it is back
  const e = ends();
  e.hooks.setUnitScale(1, 2);
  e.rec.begin(e.rt);
  check("a look main() gave is worn already", e.send(), []);
  e.units.delete(1);
  e.send();
  e.units.set(1, { id: 1 });
  check("…and put on again when it comes back", e.send(), [["setUnitScale", 1, 2]]);
  e.hooks.setUnitAnimation(8, "attack");
  check("a clip waits for a unit that has not come", e.send(), []);
  e.units.set(8, { id: 8 });
  check("…and is played once", [e.send(), e.send()], [[["setUnitAnimation", 8, "attack"]], []]);
}

{ // the camera: what the page says of its own counts only once it has done the script's last word
  const e = ends();
  e.rec.begin(e.rt);
  check("nothing moved it yet", e.rec.newer("camera", 0));
  e.hooks.applyCamera({ x: 1 });
  check("a camera from before the script moved it is old news", e.rec.newer("camera", e.page.done), false);
  e.send();
  check("…and from after it is not", e.rec.newer("camera", e.page.done));
}

{ // the script's own tables, whole
  const e = ends();
  e.rec.begin(e.rt);
  e.rt.textTags.push({ text: "+5" });
  e.send();
  e.rt.textTags.length = 0;
  e.send();
  e.send();
  check("floating text, and that there is none any more", e.tables, [["$tags", [{ text: "+5" }]], ["$tags", []]]);
  e.tables.length = 0;
  const fx = e.hooks.addSpecialEffect("t.mdl");
  e.rt.trackables.set(77, fx);
  e.send();
  check("a trackable is over the effect this end made", e.tables, [["$trackables", [[77, 100]]]]);
}

// --- HOW LONG A SOUND LASTS ----------------------------------------------------------------------
{
  const wav = (seconds, rate) => {
    const b = Buffer.alloc(44 + seconds * rate);
    b.write("RIFF", 0); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt32LE(rate, 28);
    b.write("data", 36); b.writeUInt32LE(seconds * rate, 40);
    return new Uint8Array(b);
  };
  check("a WAV", soundLength(wav(3, 22050)), 3);
  // 128 kbit/s at 44.1 kHz: 417 bytes a frame of 1152 samples
  const mp3 = new Uint8Array(417 * 100);
  for (let i = 0; i < 100; i++) mp3.set([0xff, 0xfb, 0x90, 0], i * 417);
  check("an MP3", Math.round(soundLength(mp3) * 1000), Math.round((100 * 1152 * 1000) / 44100));
  check("neither", soundLength(new Uint8Array(200)), 0);
}

process.exit(failed ? 1 : 0);
