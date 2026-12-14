// The install as the match's worker sees it (docs/sim-worker.md): the files the page read while it
// laid the match out, handed over whole. A worker cannot open the install itself (on Android the
// page reads it through a bridge only the window has), and the host's half of a match reads
// little: object tables, scripts, pathing textures. What it asks for and was not given is
// reported once, so the list the page sends can grow; the answer is "absent", as for a file the
// install does not have.

import type { DataSource } from "../vfs/types";

export const vfsKey = (path: string): string => path.replace(/\//g, "\\").toLowerCase();

export class MemoryDataSource implements DataSource {
  readonly label = "page files";
  private readonly files = new Map<string, Uint8Array>();
  private readonly known = new Set<string>();
  private readonly absent = new Set<string>();
  private readonly missed = new Set<string>();
  /** Told of a path asked for that was not handed over (and not known to be absent). */
  onMiss: ((path: string) => void) | null = null;

  constructor(files: ReadonlyArray<[string, Uint8Array]>, exists: Iterable<string>, absent: Iterable<string>) {
    for (const [p, b] of files) this.files.set(vfsKey(p), b);
    for (const p of exists) this.known.add(vfsKey(p));
    for (const p of absent) this.absent.add(vfsKey(p));
  }

  add(path: string, bytes: Uint8Array | null): void {
    const k = vfsKey(path);
    if (bytes) this.files.set(k, bytes);
    else this.absent.add(k);
  }

  private miss(path: string): void {
    const k = vfsKey(path);
    if (this.absent.has(k) || this.missed.has(k)) return;
    this.missed.add(k);
    if (isWorkerFile(path)) this.onMiss?.(path); // art it never draws is not missed
  }

  exists(path: string): boolean {
    const k = vfsKey(path);
    if (this.files.has(k) || this.known.has(k)) return true;
    if (!this.absent.has(k)) this.miss(path);
    return false;
  }

  rawBytes(path: string): Uint8Array | null {
    const b = this.files.get(vfsKey(path));
    if (b) return b;
    this.miss(path);
    return null;
  }

  read(path: string): Promise<Uint8Array> {
    const b = this.rawBytes(path);
    return b ? Promise.resolve(b) : Promise.reject(new Error(`not handed to the worker: ${path}`));
  }

  list(): string[] {
    return [...this.files.keys()];
  }
}

/** Art the worker never draws: models, textures, sounds, video, fonts. Pathing
 *  textures are the one image a host reads (a building's footprint), so they stay. */
const ART = /\.(mdx|mdl|blp|dds|tga|png|jpg|jpeg|wav|mp3|flac|ogg|avi|bik|webm|ttf|otf|mpq|w3x|w3m|w3n)$/i;
export const isWorkerFile = (path: string): boolean => !ART.test(path) || /^pathtextures\\/i.test(vfsKey(path));

/**
 * The page's side: a source that notes every path read through it that a match's host could
 * need (`isWorkerFile`), so the worker can be handed what the match was laid out with. Bytes are
 * kept by reference (no copy until they are sent).
 */
export class RecordingDataSource implements DataSource {
  readonly reads = new Map<string, Uint8Array>();
  readonly found = new Set<string>();
  readonly notFound = new Set<string>();
  constructor(readonly inner: DataSource) {}
  get label(): string {
    return this.inner.label;
  }
  exists(path: string): boolean {
    const ok = this.inner.exists(path);
    (ok ? this.found : this.notFound).add(vfsKey(path)); // a path, not bytes: every one is kept
    return ok;
  }
  rawBytes(path: string): Uint8Array | null {
    const b = this.inner.rawBytes(path);
    if (!b) this.notFound.add(vfsKey(path));
    else if (isWorkerFile(path)) this.reads.set(vfsKey(path), b);
    return b;
  }
  async read(path: string): Promise<Uint8Array> {
    const b = await this.inner.read(path);
    if (isWorkerFile(path)) this.reads.set(vfsKey(path), b);
    return b;
  }
  list(): string[] {
    return this.inner.list();
  }
  openArchive(path: string): DataSource | null {
    return (this.inner as { openArchive?: (p: string) => DataSource | null }).openArchive?.(path) ?? null;
  }
}
