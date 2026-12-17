// The viewer a match's WORKER hands the scene (docs/sim-worker.md): the same object tables and
// the same facts about the map the real one keeps, and no picture. Every model it is asked for is
// "not there", which the scene already treats as a unit with no body — so the worker's units are
// records only, and nothing it does waits on art.

import { MappedData } from "mdx-m3-viewer/dist/cjs/utils/mappeddata";
import War3Map from "mdx-m3-viewer/dist/cjs/parsers/w3x/map";
import War3MapW3i from "mdx-m3-viewer/dist/cjs/parsers/w3x/w3i/file";
import War3MapW3e from "mdx-m3-viewer/dist/cjs/parsers/w3x/w3e/file";
import War3MapViewerMap from "mdx-m3-viewer/dist/cjs/viewer/handlers/w3x/map";
import { decodeGameText } from "../vfs/gameText";
import type { DataSource } from "../vfs/types";
import { NOTHING } from "./shims";

/** The base tables the real viewer reads at construction (mapViewer.ts BASE_FILES). */
const BASE: Array<[string, keyof HeadlessViewer]> = [
  ["TerrainArt\\Terrain.slk", "terrainData"],
  ["TerrainArt\\CliffTypes.slk", "cliffTypesData"],
  ["TerrainArt\\Water.slk", "waterData"],
  ["Doodads\\Doodads.slk", "doodadsData"],
  ["Doodads\\DoodadMetaData.slk", "doodadMetaData"],
  ["Units\\DestructableData.slk", "doodadsData"],
  ["Units\\DestructableMetaData.slk", "destructableMetaData"],
  ["Units\\UnitData.slk", "unitsData"],
  ["Units\\unitUI.slk", "unitsData"],
  ["Units\\ItemData.slk", "unitsData"],
  ["Units\\UnitMetaData.slk", "unitMetaData"],
];

/** `obj`, with every member it lacks answered by NOTHING: the scene's frame reaches into the
 *  viewer and its map for the picture's sake (water, scenes, instances), and all of that is
 *  nothing here. */
export function orNothing<T extends object>(obj: T): T {
  return new Proxy(obj, {
    get(t, p, r) {
      return p in t ? Reflect.get(t, p, r) : p === "then" ? undefined : NOTHING;
    },
  });
}

export class HeadlessMap {
  readonly map = new War3Map();
  readonly centerOffset = new Float32Array(2);
  readonly mapSize = new Int32Array(2);
  readonly units: unknown[] = [];
  readonly doodads: unknown[] = [];
  readonly terrainDoodads: unknown[] = [];
  readonly tilesets: unknown[] = [];
  corners: unknown[] = [];
  unitsReady = true;
  doodadsReady = true;
  anyReady = true;
  terrainReady = true;
  cliffsReady = true;
  waterHeightOffset = 0;
  buildVersion = 0;
  readonly solverParams = { tileset: "a" };
  readonly worldScene = NOTHING;

  constructor(viewer: HeadlessViewer, buffer: Uint8Array) {
    this.map.load(buffer, true);
    const w3i = this.map.get("war3map.w3i");
    if (w3i) {
      const parser = new War3MapW3i();
      try {
        parser.load(w3i.bytes());
        this.solverParams.tileset = parser.tileset.toLowerCase();
        this.buildVersion = parser.getBuildVersion();
      } catch {
        // as the viewer: the default tileset
      }
    }
    const w3e = this.map.get("war3map.w3e");
    if (w3e) {
      const parser = new War3MapW3e();
      try {
        parser.load(w3e.bytes());
        this.centerOffset.set(parser.centerOffset);
        this.mapSize.set(parser.mapSize);
        this.corners = parser.corners;
        let tileset = parser.tileset;
        if (!viewer.waterData.getRow(`${tileset}Sha`)) tileset = "A";
        this.waterHeightOffset = viewer.waterData.getRow(`${tileset}Sha`)?.number("height") ?? 0;
      } catch (err) {
        console.warn("[sim-worker] war3map.w3e:", err);
      }
    }
    // The map's object edits, written into the viewer's global tables as the real map does.
    const mods = (this.map as unknown as { readModifications(): Record<string, unknown> }).readModifications();
    const apply = (War3MapViewerMap.prototype as unknown as { applyModificationFile(d: MappedData, m: MappedData, f: unknown): void }).applyModificationFile;
    const v = viewer;
    for (const [data, meta, key] of [
      [v.doodadsData, v.doodadMetaData, "w3d"], [v.doodadsData, v.destructableMetaData, "w3b"],
      [v.unitsData, v.unitMetaData, "w3u"], [v.unitsData, v.unitMetaData, "w3t"],
      [v.doodadsData, v.doodadMetaData, "w3dSkin"], [v.doodadsData, v.destructableMetaData, "w3bSkin"],
      [v.unitsData, v.unitMetaData, "w3uSkin"], [v.unitsData, v.unitMetaData, "w3tSkin"],
    ] as Array<[MappedData, MappedData, string]>) {
      if (mods[key]) apply.call(War3MapViewerMap.prototype, data, meta, mods[key]);
    }
  }

  die(): void {}
  load(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
}

export class HeadlessViewer {
  readonly terrainData = new MappedData();
  readonly cliffTypesData = new MappedData();
  readonly waterData = new MappedData();
  readonly doodadsData = new MappedData();
  readonly doodadMetaData = new MappedData();
  readonly destructableMetaData = new MappedData();
  readonly unitsData = new MappedData();
  readonly unitMetaData = new MappedData();
  readonly promiseMap = new Map<string, unknown>();
  readonly resourceMap = new Map<string, unknown>();
  readonly gl = NOTHING;
  readonly webgl = NOTHING;
  readonly canvas = NOTHING;
  readonly scenes: unknown[] = [];
  loadedBaseFiles = true;
  map: HeadlessMap | null = null;
  terrainModelExists: (path: string) => boolean = () => false;

  constructor(vfs: DataSource) {
    for (const [path, table] of BASE) {
      const bytes = vfs.rawBytes(path);
      if (bytes) (this[table] as MappedData).load(decodeGameText(bytes));
      else console.warn(`[sim-worker] base table missing: ${path}`);
    }
  }

  loadMap(bytes: Uint8Array): void {
    this.map = orNothing(new HeadlessMap(this, bytes));
  }

  /** Every model and texture: not there. The scene makes such a unit with no body. */
  load(): Promise<undefined> {
    return Promise.resolve(undefined);
  }
  loadGeneric(): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  addScene(): unknown {
    return NOTHING;
  }
  removeScene(): void {}
  on(): this {
    return this;
  }
  once(): this {
    return this;
  }
  off(): this {
    return this;
  }
  emit(): void {}
  startFrame(): void {}
  render(): void {}
  updateAndRender(): void {}
  clear(): void {}
}
