import type { FileEdits } from "../tables";

// The builds OpenWar3 turns into 1.30.4 at the mount, and how each one is recognised
// (src/vfs/normalize.ts, docs/versions.md).
//
// Every file beside this one is made — and proved to leave no cell of difference — by
//
//     node tools/version-survey.mjs --install <folder> --label <version>      (an MPQ build)
//     node tools/patch-extract.mjs --normalize .cdn-cache/extract/<version>
//
// and is loaded only by the install that needs it. A build's file is named after the install it
// was made from; docs/versions.md says which other releases have those same tables.

export interface Normalization {
  from: string;
  to: string;
  /** Tables the build does not have at all: path → the SLK's header row ([] for a TXT). */
  create?: Record<string, string[]>;
  files: Record<string, FileEdits>;
}

type Loader = () => Promise<unknown>;

/** Version → its edits. A version is the label its file is named after. */
const LOADERS: Record<string, Loader> = {
  "1.17a": () => import("./1.17a.json"),
  "1.18a": () => import("./1.18a.json"),
  "1.19a": () => import("./1.19a.json"),
  "1.21a": () => import("./1.21a.json"),
  "1.22a": () => import("./1.22a.json"),
  "1.25a": () => import("./1.25a.json"),
  "1.27b-partial": () => import("./1.27b-partial.json"),
  "1.28.5": () => import("./1.28.5.json"),
  "1.29.1": () => import("./1.29.1.json"),
  "1.29.2": () => import("./1.29.2.json"),
  "1.30.1": () => import("./1.30.1.json"),
  "1.31.1": () => import("./1.31.1.json"),
};

/** `buildFingerprint` (src/vfs/mpqEra.ts) of every MPQ build there is a normalization for. A build
 *  that is not here is refused at the loader. */
export const FINGERPRINTS: Record<string, string> = {
  "afef7708": "1.17a",
  "3817358e": "1.18a",
  "571d347d": "1.19a", // 1.19a, 1.19b
  "c7662e22": "1.21a", // 1.20a … 1.21b
  "675e6072": "1.22a", // 1.22a … 1.24e
  "a9a196f3": "1.25a",
  "efa22003": "1.27b-partial", // 1.27b, German and Spanish: no Custom_V1 in War3Patch.mpq
  "f16d257b": "1.28.5", // 1.25b … 1.28.5
  "a40f0594": "1.29.1",
  "d2f775db": "1.29.2",
};

export const hasNormalization = (version: string): boolean => version in LOADERS;

export async function loadNormalization(version: string): Promise<Normalization | null> {
  const load = LOADERS[version];
  if (!load) return null;
  const mod = (await load()) as { default?: Normalization } & Normalization;
  return mod.default ?? mod;
}
