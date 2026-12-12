// The marks a map draws on the minimap for itself (compat/frames.ts `FrameModel.marks`).
//
// A mark is a bare BACKDROP parented to the game's minimap and pinned to a place on the SCREEN: the
// script works out where on the minimap a unit is and puts a two-pixel picture there. W3Champions'
// Risk Europe has one for every city (three for a capital) and one for every soldier in sight, and
// re-places them five times a second, so they are painted on one canvas over the console and never
// become elements. Where a mark goes is exactly what the script said; nothing is clipped to the
// minimap, which is also how its ally-colour button keeps the face it hangs beside the picture.

import type { FrameModel, FrameObj } from "../jass/index";
import type { DataSource } from "../vfs/types";
import { blpToCanvas } from "../render/blputil";

export class MinimapMarks {
  private canvas: HTMLCanvasElement | null = null;
  private drawn = "";
  private art = new Map<string, HTMLCanvasElement | null>();

  constructor(private container: HTMLElement, private files: () => DataSource) {}

  update(model: FrameModel | null): void {
    if (!model?.marks.size || model.originHidden) {
      this.clear();
      return;
    }
    const canvas = this.canvas ??= this.container.appendChild(Object.assign(document.createElement("canvas"), { className: "script-minimap-marks" }));
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    const key = `${model.markRevision}:${w}x${h}@${dpr}`;
    if (key === this.drawn) return;
    this.drawn = key;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // The 0.8 × 0.6 box centred on the stage, y up (ui/scriptFrameTree.ts).
    const k = canvas.height / 0.6;
    for (const f of [...model.marks].filter((m) => m.visible && m.texture && m.alpha > 0).sort(order)) {
      const p = f.points[0];
      const art = p && this.picture(f.texture);
      if (!art) continue;
      const mw = f.width * f.scale * k;
      const mh = f.height * f.scale * k;
      // FRAMEPOINT_*: three columns by three rows, from the top left.
      const x = canvas.width / 2 + (p.x - 0.4) * k - (p.point % 3) * mw / 2;
      const y = canvas.height - p.y * k - Math.floor(p.point / 3) * mh / 2;
      ctx.globalAlpha = f.alpha / 255;
      ctx.drawImage(art, x, y, mw, mh);
    }
    ctx.globalAlpha = 1;
  }

  private picture(path: string): HTMLCanvasElement | null {
    const key = path.replace(/\//g, "\\");
    let art = this.art.get(key);
    if (art === undefined) {
      const bytes = this.files().rawBytes(key);
      try {
        art = bytes ? blpToCanvas(bytes) : null;
      } catch {
        art = null;
      }
      this.art.set(key, art);
    }
    return art;
  }

  private clear(): void {
    this.canvas?.remove();
    this.canvas = null;
    this.drawn = "";
  }

  dispose(): void {
    this.clear();
    this.art.clear();
  }
}

/** A higher BlzFrameSetLevel over a lower one, then the order they were made in. */
const order = (a: FrameObj, b: FrameObj): number => Number(a.extra?.level ?? 0) - Number(b.extra?.level ?? 0) || a.handleId - b.handleId;
