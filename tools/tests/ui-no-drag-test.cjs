// Nothing comes off the page under the mouse (src/ui/noDrag.ts) but what says it may: the observer
// bar's gold, lumber and food icons did, and an item in a hero's pocket still has to.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));

class Node { constructor(parent) { this.parentElement = parent ?? null; } }
class Element extends Node {
  constructor(parent, draggable) { super(parent); this.draggable = draggable; }
  closest() { return this.draggable !== undefined ? this : this.parentElement?.closest() ?? null; }
  matches() { return this.draggable === "true"; }
}
let heard;
Object.assign(globalThis, { Node, Element, window: { addEventListener: (type, fn) => { if (type === "dragstart") heard = fn; } } });
require("../../.sim-build/src/ui/noDrag.js");

let failed = 0;
const check = (what, target, want) => {
  let moved = true;
  heard({ target, preventDefault: () => { moved = false; } });
  const ok = moved === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
};
const page = new Element(), full = new Element(page, "true"), held = new Element(page, "false");
check("an icon stays where it is", new Element(page), false);
check("so does selected text", new Node(page), false);
check("an item comes out of its pocket", full, true);
check("...by the picture in it too", new Element(full), true);
check("a stunned hero's does not", held, false);
check("...nor by its picture", new Element(held), false);
console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
