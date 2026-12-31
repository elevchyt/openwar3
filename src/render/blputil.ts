import { BlpImage } from "mdx-m3-viewer/dist/cjs/parsers/blp/image";
import { DdsImage } from "mdx-m3-viewer/dist/cjs/parsers/dds/image";
import TgaImage from "mdx-m3-viewer/dist/cjs/parsers/tga/image";
import { FX_CANVAS } from "./mobilePerf";
import { clearEdgeVeil } from "../ui/consoleCaps";

// Decode BLP1 bytes into DOM-usable images (plan §10: HUD chrome/icons come
// from the real game files when an install is mounted).

export interface BlpOptions {
  /** Draw a PAINTED texture whose alpha channel is entirely zero as opaque — the night elf
   *  and undead menu button faces. Opt-in, and only the UI chrome opts in: see reviveDeadAlpha. */
  reviveDeadAlpha?: boolean;
  /** A console tile, whose edges a mod may have left a faint line on (ui/consoleCaps.ts). */
  consoleTile?: boolean;
  /** The canvas is wanted for its bytes, not to be drawn from: keep it in memory. */
  readBack?: boolean;
}

/** On a PHONE the decoded image's canvas stays in memory, not on the GPU (render/mobilePerf.ts
 *  `FX_CANVAS`): it is read back (a data URL) or drawn into another canvas, never shown, and each
 *  GPU-backed one was a surface the browser's GPU thread made and read back — the icon warmer's
 *  sixty a second took a frame's worth of that thread's time. On a desktop only the ones that ARE
 *  read back: a 64×64 icon's data URL waited 60–80 ms for a busy graphics card to hand it over,
 *  once a second for as long as the warmer ran. */
const CPU_CANVAS = FX_CANVAS;
const READ_BACK: CanvasRenderingContext2DSettings = { willReadFrequently: true };

export function blpToCanvas(bytes: Uint8Array, opts: BlpOptions = {}): HTMLCanvasElement | null {
  // A map may import its art as TARGA under any name a texture is asked for by — an item icon
  // `BTN….tga`, a cinematic filter mask in `war3mapImported\` (RLE, 32-bit). The game reads
  // either format wherever it reads an image, so the bytes decide, not the caller.
  const kept = opts.readBack ? READ_BACK : CPU_CANVAS;
  if (isDds(bytes)) return ddsToCanvas(bytes, kept, opts.consoleTile);
  if (!isBlp(bytes)) return tgaToCanvas(bytes, kept);
  try {
    const image = new BlpImage();
    image.load(bytes);
    const data = image.getMipmap(0);
    if (opts.reviveDeadAlpha) reviveDeadAlpha(data);
    if (opts.consoleTile) clearEdgeVeil(data.data, data.width, data.height);
    const canvas = document.createElement("canvas");
    canvas.width = data.width;
    canvas.height = data.height;
    canvas.getContext("2d", kept)!.putImageData(data, 0, 0);
    return canvas;
  } catch {
    return null;
  }
}

/** Does this file start with a BLP magic (`BLP0`/`BLP1`/`BLP2`)? */
function isBlp(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x42 && bytes[1] === 0x4c && bytes[2] === 0x50;
}

/** …or with a DDS's (`DDS `)? */
function isDds(bytes: Uint8Array): boolean {
  return bytes.length >= 128 && bytes[0] === 0x44 && bytes[1] === 0x44 && bytes[2] === 0x53 && bytes[3] === 0x20;
}

/** The DDS twin of `blpToCanvas` — what a 1.32+ editor's map imports its icons as. */
function ddsToCanvas(bytes: Uint8Array, kept = CPU_CANVAS, consoleTile = false): HTMLCanvasElement | null {
  try {
    const image = new DdsImage();
    image.load(bytes.slice()); // a copy: the parser reads the header off the START of the buffer behind the view
    const { width, height, data } = image.getMipmap(0);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const rgba = new Uint8ClampedArray(data);
    if (consoleTile) clearEdgeVeil(rgba, width, height);
    canvas.getContext("2d", kept)!.putImageData(new ImageData(rgba, width, height), 0, 0);
    return canvas;
  } catch {
    return null;
  }
}

/** The TGA twin of `blpToCanvas` — a map's `war3mapPreview.tga` is the one TGA the UI draws
 *  (Bleach vs One Piece's is a plain 24-bit 256×256). */
export function tgaToCanvas(bytes: Uint8Array, kept = CPU_CANVAS): HTMLCanvasElement | null {
  try {
    const image = new TgaImage();
    image.load(bytes);
    const data = image.data;
    if (!data) return null;
    const canvas = document.createElement("canvas");
    canvas.width = data.width;
    canvas.height = data.height;
    canvas.getContext("2d", kept)!.putImageData(data, 0, 0);
    return canvas;
  } catch {
    return null;
  }
}

/**
 * A PAINTED image whose alpha channel is entirely zero, made opaque — **before it ever
 * touches a canvas**, which is the whole point of doing it here.
 *
 * Six BLPs in the MPQ-era install decode to nothing but transparent pixels, and four of them
 * are the button faces the night elf and undead menus are made of
 * (`nightelf-options-button-background.blp` + its `-down` twin, and the undead pair). They
 * are fully painted 256×256 images — the night elf one is a green marble in 200+ distinct
 * colours — carrying a dead alpha channel, and the game plainly draws them: an EscMenu
 * button under the night elf skin is a green carved face, not the bare gold border that
 * honouring the alpha leaves behind. (The human and orc sections point the same key at art
 * with a live alpha — 191 flat, the translucent slate — so the channel is read wherever it
 * says anything. This is only the case where it says nothing at all.)
 *
 * **Why the decoder and not the drawing code.** A canvas stores its pixels PREMULTIPLIED, so
 * `putImageData` of (0, 30, 9, α=0) reads back as (0, 0, 0, 0): the colour is destroyed on
 * the way in, and any repair attempted downstream is working on black. That is exactly how
 * the first fix for this failed — it lived in the FDF backdrop compositor, looked at the
 * finished canvas, saw one flat colour, concluded "blank" and left the faces invisible, so
 * the night elf menus rendered with the panel's grey showing through where the green belongs.
 *
 * **A blank is not art, and this must not touch one.** The other two dead-alpha files exist
 * to be invisible — `blank-background.blp` is what `QuestDialogCompletedMouseOverHighlight`
 * names to say "this row does not highlight" (and it IS used as a backdrop background,
 * including by the cinematic panel's `CinematicPortraitCover`, where forcing it opaque puts
 * a black plate over the 3D bust), and `ShadowBuildingNull.blp` is a null shadow. What tells
 * them apart is the picture: the button faces are painted, a blank is ONE flat colour end to
 * end — so a single-colour texture is left exactly as it is. `blank-background` is 32×32 of
 * pure black and passes that test.
 *
 * `ShadowBuildingNull` does NOT (it is 4×4 of black with three stray red pixels of encoder
 * ringing), which is why this is opt-in rather than applied to every BLP the game decodes:
 * only the UI chrome asks for it, and the shadow pass — the one caller that would be
 * ruined by a black plate — shares the same decoder. Scope, not cleverness, keeps them apart.
 */
function reviveDeadAlpha(data: ImageData): void {
  const d = data.data;
  for (let i = 3; i < d.length; i += 4) if (d[i] !== 0) return; // a live alpha: honour it
  for (let i = 4; i < d.length; i += 4) {
    if (d[i] !== d[0] || d[i + 1] !== d[1] || d[i + 2] !== d[2]) {
      for (let a = 3; a < d.length; a += 4) d[a] = 255;
      return;
    }
  }
  // …one flat colour end to end: a blank, and it is meant to be invisible.
}

export function blpToDataUrl(bytes: Uint8Array, opts: BlpOptions = {}): string | null {
  return blpToCanvas(bytes, { ...opts, readBack: true })?.toDataURL() ?? null;
}
