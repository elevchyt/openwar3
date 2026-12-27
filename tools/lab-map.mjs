// The map AROUND a lab's script (tools/creep-lab, tools/scene-lab): flat ground, an information file
// and the archive the client insists on. Everything is made here; no file of the game's is copied.

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const parsers = path.join(path.dirname(fileURLToPath(import.meta.url)), "../node_modules/mdx-m3-viewer/dist/cjs/parsers");
const { Archive } = require(path.join(parsers, "mpq")).default;
const W3i = require(path.join(parsers, "w3x/w3i/file")).default;
const Player = require(path.join(parsers, "w3x/w3i/player")).default;
const Force = require(path.join(parsers, "w3x/w3i/force")).default;

/** The camera bounds of a square map of `cells`, as SetCameraBounds takes them. */
export function playable(cells, edge) {
  const half = (cells * 128) / 2;
  const cam = [-half + edge.left * 128 + 512, -half + edge.bottom * 128 + 256, half - edge.right * 128 - 512, half - edge.top * 128 - 256];
  return { half, camera: [cam[0], cam[1], cam[2], cam[3], cam[0], cam[3], cam[2], cam[1]] };
}

/** The bytes of a map: `seats` are the players in order, `edge` the unplayable rim in cells. */
export function labMap({ title, description, script, cells: CELLS, edge: EDGE, seats, roc: ROC = false }) {
  const { half: HALF, camera } = playable(CELLS, EDGE);

  // --- the ground: war3map.w3e v11, flat Lordaeron grass, nothing on it --------------------------------
  function terrain() {
    const ground = ["Ldrt", "Ldro", "Ldrg", "Lrok", "Lgrs", "Lgrd"], cliff = ["CLdi", "CLgr"];
    const n = CELLS + 1;
    const b = Buffer.alloc(4 + 4 + 1 + 4 + 4 + ground.length * 4 + 4 + cliff.length * 4 + 16 + n * n * 7);
    let p = b.write("W3E!", 0, "latin1");
    p = b.writeInt32LE(11, p);
    p += b.write("L", p, "latin1");
    p = b.writeInt32LE(0, p);
    p = b.writeInt32LE(ground.length, p);
    for (const g of ground) p += b.write(g, p, "latin1");
    p = b.writeInt32LE(cliff.length, p);
    for (const c of cliff) p += b.write(c, p, "latin1");
    p = b.writeInt32LE(n, p);
    p = b.writeInt32LE(n, p);
    p = b.writeFloatLE(-HALF, p);
    p = b.writeFloatLE(-HALF, p);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const rim = x < EDGE.left || x > CELLS - EDGE.right || y < EDGE.bottom || y > CELLS - EDGE.top;
        p = b.writeUInt16LE(0x2000, p); // height 0
        p = b.writeUInt16LE(0x2000 | (rim ? 0x4000 : 0), p); // water level, and the rim's own bit
        p = b.writeUInt8(4 | (rim ? 0x80 : 0), p); // grass; 0x80 the boundary
        p = b.writeUInt8(0, p);
        p = b.writeUInt8(0xf2, p); // no cliff, layer 2 (ground level)
      }
    }
    return b;
  }
  function pathing() {
    const n = CELLS * 4;
    const b = Buffer.alloc(16 + n * n, 0x40); // walkable, buildable, no water
    b.write("MP3W", 0, "latin1");
    b.writeInt32LE(0, 4);
    b.writeInt32LE(n, 8);
    b.writeInt32LE(n, 12);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (x < EDGE.left * 4 || x >= n - EDGE.right * 4 || y < EDGE.bottom * 4 || y >= n - EDGE.top * 4) b[16 + y * n + x] = 0xce;
    }
    return b;
  }
  function doodads() {
    const b = Buffer.alloc(24);
    b.write("W3do", 0, "latin1");
    b.writeInt32LE(8, 4);
    b.writeInt32LE(11, 8); // then no trees, special version 0, no special doodads
    return b;
  }

  // --- what the World Editor always writes and 1.30.4 does without: a minimap picture (a BLP1 of one palette
  // colour) and the empty lists. Reforged closed itself twice while these were missing (tools/creep-level-lab).
  function minimap() {
    const levels = [];
    for (let n = 256; n >= 1; n >>= 1) levels.push(Buffer.alloc(n * n)); // every pixel is palette entry 0
    const head = Buffer.alloc(156 + 1024);
    head.write("BLP1", 0, "latin1");
    [1, 0, 256, 256, 5, 1].forEach((v, i) => head.writeInt32LE(v, 4 + i * 4)); // palette, no alpha, 256x256, mipmaps
    let at = head.length;
    levels.forEach((l, i) => { head.writeInt32LE(at, 28 + i * 4); head.writeInt32LE(l.length, 92 + i * 4); at += l.length; });
    head.set([32, 84, 40, 255], 156); // grass, blue first
    return Buffer.concat([head, ...levels]);
  }
  const list = (...ints) => { const b = Buffer.alloc(ints.length * 4); ints.forEach((v, i) => b.writeInt32LE(v, i * 4)); return b; };
  const units = () => Buffer.concat([Buffer.from("W3do"), list(8, 11, 0)]);

  // --- war3map.w3i v25 (Reign of Chaos: v18) ---------------------------------------------------------------------------------
  function info() {
    const w = new W3i();
    w.version = ROC ? 18 : 25;
    w.saves = 1;
    w.editorVersion = 6061;
    w.name = title;
    w.author = "OpenWar3";
    w.description = description;
    w.recommendedPlayers = "1";
    w.cameraBounds.set(camera);
    w.cameraBoundsComplements.set([EDGE.left, EDGE.right, EDGE.bottom, EDGE.top]);
    w.playableSize.set([CELLS - EDGE.left - EDGE.right, CELLS - EDGE.bottom - EDGE.top]);
    // 0x20 fixed player settings + 0x40 custom forces, so both computer seats fill themselves;
    // 0x400 map properties seen; 0x8000 | 0x4000 as stock TFT maps have. NOT 0x4 (melee).
    w.flags = 0xc460;
    w.tileset = "L";
    w.campaignBackground = -1;
    // The field after the subtitle is the GAME DATA SET (docs/map-compatibility.md): 2 is "melee,
    // latest patch", the numbers a ladder game is played with, on a map that is not a melee one.
    w.loadingScreen = 2;
    w.fogHeight.set([3000, 5000]);
    w.fogDensity = 0.5;
    w.fogColor.set([0, 0, 0, 255]);
    w.waterVertexColor.set([255, 255, 255, 255]);
    w.players = seats.map((s, id) => Object.assign(new Player(), { id, type: s.computer ? 2 : 1, race: s.race, isFixedStartPosition: 1, name: s.name }));
    w.players.forEach((p, i) => p.startLocation.set([512 * (i - 1), 0])); // as the scripts' config() has them
    w.forces = seats.map((s, id) => Object.assign(new Force(), { flags: 0, playerMasks: 1 << id, name: s.force ?? s.name }));
    return Buffer.from(w.save());
  }

  // --- the archive, behind the 512-byte header the client insists on (docs/turning.md) -------------------
  const mpq = new Archive();
  mpq.hashTable.addEmpties(28); // it opens with 4 slots, and a hash table's size is a power of two
  const add = (name, bytes) => { if (!mpq.set(name, new Uint8Array(bytes))) throw new Error(`could not add ${name}`); };
  add("war3map.w3e", terrain());
  add("war3map.w3i", info());
  add("war3map.wpm", pathing());
  add("war3map.doo", doodads());
  add("war3map.shd", Buffer.alloc(CELLS * CELLS * 16));
  add("war3map.wts", Buffer.from("\ufeffSTRING 1\r\n{\r\nOpenWar3\r\n}\r\n"));
  add("war3mapMap.blp", minimap());
  add("war3map.mmp", list(0, 0));
  add("war3map.w3r", list(5, 0));
  add("war3map.w3c", list(0, 0));
  add("war3mapUnits.doo", units());
  add("war3map.j", Buffer.from(script, "latin1"));
  const body = mpq.save();
  const head = Buffer.alloc(512);
  let at = head.write("HM3W", 0, "latin1");
  at = head.writeInt32LE(0, at);
  at += head.write(`${title}\0`, at, "latin1");
  at = head.writeInt32LE(0xc460, at);
  head.writeInt32LE(3, at);
  return Buffer.concat([head, body]);
}
