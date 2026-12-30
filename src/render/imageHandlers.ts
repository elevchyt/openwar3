// The picture formats a viewer reads: BLP, TGA and DDS, told apart by their bytes.
//
// A viewer draws a texture it has no handler for as plain white. The match's viewer registers all
// three (War3MapViewer's constructor); the small ones — the portrait, the day/night clock, the
// menus, the loading and score screens — go through `addImageHandlers`, since a map's or a mod's
// art may be any of them under a `.blp` name (vfs/mods.ts).

import blpHandler from "mdx-m3-viewer/dist/cjs/viewer/handlers/blp/handler";
import BlpTexture from "mdx-m3-viewer/dist/cjs/viewer/handlers/blp/texture";
import tgaHandler from "mdx-m3-viewer/dist/cjs/viewer/handlers/tga/handler";
import ddsHandler from "mdx-m3-viewer/dist/cjs/viewer/handlers/dds/handler";
import DdsTexture from "mdx-m3-viewer/dist/cjs/viewer/handlers/dds/texture";
import { BlpImage } from "mdx-m3-viewer/dist/cjs/parsers/blp/image";
import { DdsImage } from "mdx-m3-viewer/dist/cjs/parsers/dds/image";
import { completeBlpMipmaps } from "./blpMipmaps";
import { completeMipmaps } from "./ddsMipmaps";

interface S3tc { COMPRESSED_RGB_S3TC_DXT1_EXT: number; COMPRESSED_RGBA_S3TC_DXT1_EXT: number; COMPRESSED_RGBA_S3TC_DXT3_EXT: number; COMPRESSED_RGBA_S3TC_DXT5_EXT: number }

/**
 * A DXT1 has one bit of transparency, and Direct3D always honours it; the library uploads every DXT1 as the
 * kind that has none. Vision Mod's ground is such pictures, and the edge of a grass tile lay as a black
 * square over the dirt. A picture that uses no transparency is the same either way.
 */
function seeThroughDxt1({ webgl: { extensions } }: { webgl: { extensions: Record<string, S3tc | null> } }): void {
  const s3tc = extensions["WEBGL_compressed_texture_s3tc"];
  if (!s3tc || s3tc.COMPRESSED_RGB_S3TC_DXT1_EXT === s3tc.COMPRESSED_RGBA_S3TC_DXT1_EXT) return;
  extensions["WEBGL_compressed_texture_s3tc"] = {
    COMPRESSED_RGB_S3TC_DXT1_EXT: s3tc.COMPRESSED_RGBA_S3TC_DXT1_EXT, COMPRESSED_RGBA_S3TC_DXT1_EXT: s3tc.COMPRESSED_RGBA_S3TC_DXT1_EXT,
    COMPRESSED_RGBA_S3TC_DXT3_EXT: s3tc.COMPRESSED_RGBA_S3TC_DXT3_EXT, COMPRESSED_RGBA_S3TC_DXT5_EXT: s3tc.COMPRESSED_RGBA_S3TC_DXT5_EXT,
  };
}

/** The library's DDS texture, over a mipmap chain WebGL will sample (`completeMipmaps`). */
class CompleteDdsTexture extends DdsTexture {
  constructor(source: ConstructorParameters<typeof DdsTexture>[0], data: ConstructorParameters<typeof DdsTexture>[1]) {
    let image = source;
    if (!(image instanceof DdsImage)) {
      image = new DdsImage();
      const bytes = source as unknown as Uint8Array | ArrayBuffer;
      image.load(bytes instanceof Uint8Array ? bytes.slice() : bytes); // the parser reads the header off the START of the buffer behind the view
    }
    completeMipmaps(image);
    seeThroughDxt1(data.viewer as unknown as { webgl: { extensions: Record<string, S3tc | null> } });
    super(image, data);
  }
}

/** …and its BLP texture, over the same. */
class CompleteBlpTexture extends BlpTexture {
  constructor(source: ConstructorParameters<typeof BlpTexture>[0], data: ConstructorParameters<typeof BlpTexture>[1]) {
    let image = source;
    if (!(image instanceof BlpImage)) {
      image = new BlpImage();
      image.load(source as Parameters<BlpImage["load"]>[0]);
    }
    completeBlpMipmaps(image);
    super(image, data);
  }
}

// On the handlers themselves, which are one object each shared by every viewer, the match's included.
blpHandler.resource = CompleteBlpTexture;
ddsHandler.resource = CompleteDdsTexture;

export function addImageHandlers(viewer: { addHandler(handler: unknown): boolean }): void {
  viewer.addHandler(blpHandler);
  viewer.addHandler(tgaHandler);
  viewer.addHandler(ddsHandler);
}
