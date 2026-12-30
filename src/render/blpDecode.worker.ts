// The BLP texture decoder's worker (render/blpDecode.ts): a BLP1 file's JPEG mipmaps decoded off
// the page's thread, handed back as RGBA pixels (transferred, not copied).
import { BlpImage } from "mdx-m3-viewer/dist/cjs/parsers/blp/image";
import { completeBlpMipmaps } from "./blpMipmaps";

interface Job {
  id: number;
  bytes: Uint8Array;
  levels: number[];
}

self.onmessage = (e: MessageEvent<Job>): void => {
  const { id, bytes, levels } = e.data;
  try {
    const image = new BlpImage();
    image.load(bytes);
    completeBlpMipmaps(image);
    const out = levels.map((level) => {
      const d = image.getMipmap(level);
      return { width: d.width, height: d.height, data: d.data };
    });
    (self as unknown as Worker).postMessage({ id, mips: out }, out.map((m) => m.data.buffer as ArrayBuffer));
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) });
  }
};
