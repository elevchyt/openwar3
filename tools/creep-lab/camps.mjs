// The creep camps of the common melee maps, read at build time out of the maps in this install
// (the stock ones, and the W3Champions pool when it has been downloaded). Nothing of a map is kept
// here but its NAME: a map that is not there is stepped over, and says so.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const parsers = path.join(REPO, "node_modules/mdx-m3-viewer/dist/cjs/parsers/w3x");
const War3Map = require(path.join(parsers, "map")).default;
const UnitsDoo = require(path.join(parsers, "unitsdoo/file")).default;

const MAPS = [
  "EchoIsles", "NorthernIsles", "LastRefuge", "Springtime", "TurtleRock", "TwistedMeadows", "AutumnLeaves",
  "ShallowGrave", "Tidehunters", "Hammerfall", "TerenasStand_LV", "LostTemple", "GnollWood",
];
const NEUTRAL_HOSTILE = [24, 12]; // the editor's slot on the 24-player table and on the 12-player one
const LINK = 420; // OURS: creeps closer than this to one another are one camp

function* mapFiles(dir) {
  for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    if (e.isDirectory()) yield* mapFiles(path.join(dir, e.name));
    else if (/\.w3[xm]$/i.test(e.name)) yield path.join(dir, e.name);
  }
}

function creepsOf(file) {
  const map = new War3Map();
  map.load(new Uint8Array(fs.readFileSync(file)));
  const bytes = map.get("war3mapUnits.doo")?.bytes();
  // a map saved by a later editor writes a skin id beside each unit: read whichever way makes sense
  for (const build of [0, 200]) {
    try {
      const doo = new UnitsDoo();
      doo.load(bytes, build);
      if (!doo.units.every((u) => /^\w{4}$/.test(u.id))) continue;
      const slot = doo.units.some((u) => u.player >= 24) ? NEUTRAL_HOSTILE[0] : NEUTRAL_HOSTILE[1];
      return doo.units.filter((u) => u.player === slot);
    } catch { /* the other layout */ }
  }
  throw new Error(`${file}: war3mapUnits.doo reads neither way`);
}

/** Every different camp: its units round its own middle, turned so that it looks south. */
export function readCamps(isCreep) {
  const files = [...mapFiles(path.join(REPO, "Warcraft III", "Maps"))].filter((f) => !/_ROC|_atr|FFA/i.test(f));
  const camps = new Map(), missing = [];
  for (const name of MAPS) {
    const mine = files.filter((f) => path.basename(f).replace(/^\(\d+\)|^\d+_w3c_\d+_\d+_/, "").toLowerCase().startsWith(name.toLowerCase()));
    if (!mine.length) missing.push(name);
    for (const f of mine) {
      const left = creepsOf(f);
      while (left.length) {
        const c = [left.pop()];
        for (let i = 0; i < c.length; i++) {
          for (let k = left.length - 1; k >= 0; k--) {
            if (Math.hypot(left[k].location[0] - c[i].location[0], left[k].location[1] - c[i].location[1]) < LINK) c.push(...left.splice(k, 1));
          }
        }
        if (c.length > 8 || !c.every((u) => isCreep(u.id))) continue; // a random slot, or a creep of the map's own
        const key = c.map((u) => u.id).sort().join(" ");
        if (camps.has(key)) { if (!camps.get(key).maps.includes(name)) camps.get(key).maps.push(name); continue; }
        const mx = c.reduce((n, u) => n + u.location[0], 0) / c.length, my = c.reduce((n, u) => n + u.location[1], 0) / c.length;
        const look = Math.atan2(c.reduce((n, u) => n + Math.sin(u.angle), 0), c.reduce((n, u) => n + Math.cos(u.angle), 0));
        const turn = -Math.PI / 2 - look, cos = Math.cos(turn), sin = Math.sin(turn);
        camps.set(key, {
          maps: [name],
          units: c.map((u) => {
            const x = u.location[0] - mx, y = u.location[1] - my;
            return {
              id: u.id, x: Math.round(x * cos - y * sin), y: Math.round(x * sin + y * cos),
              face: Math.round((((u.angle + turn) * 180) / Math.PI + 720) % 360), camp: u.targetAcquisition === -2,
            };
          }),
        });
      }
    }
  }
  return { camps: [...camps.values()], missing };
}
