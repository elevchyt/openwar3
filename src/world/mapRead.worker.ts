// The map reader's worker (world/mapRead.ts): a map archive opened, unpacked and parsed off the
// page's thread. One job at a time, answered in the order they were asked.
import { BlpImage } from "mdx-m3-viewer/dist/cjs/parsers/blp/image";
import { parseMapInfo } from "./mapInfo";
import { readMapPreview } from "./mapPreview";
import type { MapReadJob, MapReadReply } from "./mapRead";

const post = (m: MapReadReply, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(m, transfer);

const bytesOf = async (src: File | Uint8Array): Promise<Uint8Array> =>
  src instanceof Uint8Array ? src : new Uint8Array(await src.arrayBuffer());

/** A stored (uncompressed) file comes back as a VIEW of the archive, and posting a view posts the
 *  whole buffer behind it — a megabyte map for a minimap. */
const own = (b: Uint8Array | null): Uint8Array | null => (b && b.byteLength !== b.buffer.byteLength ? b.slice() : b);

async function answer(job: MapReadJob): Promise<void> {
  if (job.op === "info") {
    const info = parseMapInfo(await bytesOf(job.src), job.name);
    post({ id: job.id, value: { ...info, minimap: own(info.minimap), previewImage: own(info.previewImage) } });
  } else if (job.op === "preview") {
    // Which neutral buildings earn a glyph is the install's unit table, which is the page's. Only
    // a map with no `war3map.mmp` asks; that one is handed back to be read there.
    let asked = false;
    const preview = readMapPreview(await bytesOf(job.src), () => (asked = true));
    post({ id: job.id, value: asked ? "needs-units" : preview });
  } else {
    const image = new BlpImage();
    image.load(job.bytes);
    const { width, height, data } = image.getMipmap(0);
    post({ id: job.id, value: { width, height, data } }, [data.buffer as ArrayBuffer]);
  }
}

let last: Promise<void> = Promise.resolve();
self.onmessage = (e: MessageEvent<MapReadJob>): void => {
  last = last.then(() => answer(e.data)).catch((err) => post({ id: e.data.id, error: err instanceof Error ? err.message : String(err) }));
};
