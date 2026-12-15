// The floating status bars drawn INTO the world's WebGL frame — a phone's (render/mobilePerf.ts).
//
// On a desktop the bars are DOM (render/worldOverlays.ts), and that is cheap there. On a phone it
// is not: a bar is an element in the world layer, and one that moves — every bar over a unit that
// walks, every bar when the camera pans — makes the browser repaint that layer and raster it
// again on its GPU thread, every frame. On a Galaxy A51 (Mali-G72) that raster was 200–300 ms of
// every second in a MiniRPG fight, more than the game's whole 3D frame cost the same thread, and
// it held the page near 30 fps. Drawn here instead, the bars are one draw call more in a frame
// the GPU is drawing anyway, and the page repaints nothing when they move.
//
// The look is the DOM bar's, measured in the same CSS pixels (worldOverlays.ts sizes them all):
// the black frame, the game's own bar slab (`human-healthbar-fill.blp`, untinted — the HUD's
// `--statbar-plain`) multiplied by the state's colour and cut to the fraction, the thinner mana
// bar under it, a hero's gold panel with its level in a dark square, a garrison's slots. Until
// the slab has loaded, the fill is the placeholder's flat colour with its shading faked, as the
// stylesheet's is.
//
// Same GL discipline as the other overlay passes (lightningOverlay.ts): every bit of state this
// touches is put back.

import { pipelineState } from "./glPipelineState";

const VERT = `
attribute vec2 aPos;
attribute vec2 aUv;
attribute vec4 aColor;
uniform vec2 uSize;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  vUv = aUv;
  vColor = aColor;
  gl_Position = vec4(aPos.x / uSize.x * 2.0 - 1.0, 1.0 - aPos.y / uSize.y * 2.0, 0.0, 1.0);
}`;

const FRAG = `
precision mediump float;
uniform sampler2D uTex;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  gl_FragColor = texture2D(uTex, vUv) * vColor;
}`;

// The atlas: the slab across the top rows, a white block for the flat colours, the ten digits.
const ATLAS_W = 256;
const ATLAS_H = 64;
const SLAB = { x: 0, y: 0, w: 128, h: 16 };
const WHITE = { x: 132, y: 2, w: 4, h: 4 };
const DIGIT = { x: 0, y: 24, w: 20, h: 32 }; // cell; digit i at x = i * w

const FLOATS_PER_VERT = 8;

export class BarGl {
  private program: WebGLProgram;
  private buf: WebGLBuffer;
  private tex: WebGLTexture;
  private aPos: number;
  private aUv: number;
  private aColor: number;
  private uSize: WebGLUniformLocation | null;
  private uTex: WebGLUniformLocation | null;
  private data = new Float32Array(FLOATS_PER_VERT * 6 * 512);
  private verts = 0;
  private atlas: HTMLCanvasElement;
  private slabReady = false;
  private slabUrl = "";
  private dirtyAtlas = true;
  private maxAttribs: number;
  /** The drawing buffer the quads were laid out for (device pixels). */
  private w = 1;
  private h = 1;

  constructor(private gl: WebGLRenderingContext) {
    const vs = this.shader(gl.VERTEX_SHADER, VERT);
    const fs = this.shader(gl.FRAGMENT_SHADER, FRAG);
    const p = gl.createProgram()!;
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    this.program = p;
    this.aPos = gl.getAttribLocation(p, "aPos");
    this.aUv = gl.getAttribLocation(p, "aUv");
    this.aColor = gl.getAttribLocation(p, "aColor");
    this.uSize = gl.getUniformLocation(p, "uSize");
    this.uTex = gl.getUniformLocation(p, "uTex");
    this.buf = gl.createBuffer()!;
    this.tex = gl.createTexture()!;
    this.maxAttribs = gl.getParameter(gl.MAX_VERTEX_ATTRIBS) as number;
    this.atlas = document.createElement("canvas");
    this.atlas.width = ATLAS_W;
    this.atlas.height = ATLAS_H;
    this.paintAtlas(null);
  }

  private shader(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  }

  /** The slab, the white block and the digits, into the atlas canvas (uploaded on next draw). */
  private paintAtlas(slab: HTMLImageElement | null): void {
    const ctx = this.atlas.getContext("2d")!;
    ctx.clearRect(0, 0, ATLAS_W, ATLAS_H);
    ctx.imageSmoothingEnabled = false;
    if (slab) {
      ctx.drawImage(slab, SLAB.x, SLAB.y, SLAB.w, SLAB.h);
    } else {
      // The stylesheet's placeholder shading: a lit top, a darker foot.
      const g = ctx.createLinearGradient(0, SLAB.y, 0, SLAB.y + SLAB.h);
      g.addColorStop(0, "rgb(255,255,255)");
      g.addColorStop(0.22, "rgb(200,200,200)");
      g.addColorStop(1, "rgb(140,140,140)");
      ctx.fillStyle = g;
      ctx.fillRect(SLAB.x, SLAB.y, SLAB.w, SLAB.h);
    }
    ctx.fillStyle = "#fff";
    ctx.fillRect(WHITE.x - 2, WHITE.y - 2, WHITE.w + 4, WHITE.h + 4);
    ctx.font = `700 ${DIGIT.h - 6}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i < 10; i++) {
      const cx = DIGIT.x + i * DIGIT.w + DIGIT.w / 2;
      const cy = DIGIT.y + DIGIT.h / 2;
      ctx.fillStyle = "#000";
      ctx.fillText(String(i), cx, cy + 1.5); // the DOM badge's 1px drop shadow
      ctx.fillStyle = "#fff";
      ctx.fillText(String(i), cx, cy);
    }
    this.dirtyAtlas = true;
  }

  /** Pick up the game's slab once the HUD has baked it (`--statbar-plain` on :root). */
  private watchSlab(): void {
    if (this.slabReady) return;
    const v = document.documentElement.style.getPropertyValue("--statbar-plain").trim();
    const m = /^url\(["']?(.*?)["']?\)$/.exec(v);
    if (!m || m[1] === this.slabUrl) return;
    this.slabUrl = m[1];
    const img = new Image();
    img.onload = () => {
      this.slabReady = true;
      this.paintAtlas(img);
    };
    img.src = m[1];
  }

  /** Start a frame's bars, laid out for a drawing buffer of w × h device pixels. */
  begin(w: number, h: number): void {
    this.verts = 0;
    this.w = w;
    this.h = h;
    this.watchSlab();
  }

  private push(x0: number, y0: number, x1: number, y1: number, u0: number, v0: number, u1: number, v1: number, r: number, g: number, b: number, a: number, r2 = r, g2 = g, b2 = b): void {
    if ((this.verts + 6) * FLOATS_PER_VERT > this.data.length) {
      const grown = new Float32Array(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    const d = this.data;
    let o = this.verts * FLOATS_PER_VERT;
    const put = (x: number, y: number, u: number, v: number, top: boolean): void => {
      d[o++] = x;
      d[o++] = y;
      d[o++] = u / ATLAS_W;
      d[o++] = v / ATLAS_H;
      d[o++] = top ? r : r2;
      d[o++] = top ? g : g2;
      d[o++] = top ? b : b2;
      d[o++] = a;
    };
    put(x0, y0, u0, v0, true);
    put(x1, y0, u1, v0, true);
    put(x0, y1, u0, v1, false);
    put(x1, y0, u1, v0, true);
    put(x1, y1, u1, v1, false);
    put(x0, y1, u0, v1, false);
    this.verts += 6;
  }

  /** A flat rectangle (colours 0..1), optionally shaded top → bottom. */
  rect(x: number, y: number, w: number, h: number, r: number, g: number, b: number, a = 1, r2 = r, g2 = g, b2 = b): void {
    if (w <= 0 || h <= 0) return;
    this.push(x, y, x + w, y + h, WHITE.x + 1, WHITE.y + 1, WHITE.x + 3, WHITE.y + 3, r, g, b, a, r2, g2, b2);
  }

  /** The slab stretched across `fullW` and cut to `frac` of it, tinted (colours 0..1). */
  fill(x: number, y: number, fullW: number, h: number, frac: number, r: number, g: number, b: number): void {
    const w = fullW * Math.max(0, Math.min(1, frac));
    if (w <= 0 || h <= 0) return;
    const f = Math.max(0, Math.min(1, frac));
    this.push(x, y, x + w, y + h, SLAB.x, SLAB.y, SLAB.x + SLAB.w * f, SLAB.y + SLAB.h, r, g, b, 1);
  }

  /** A number in the badge font, centred on (cx, cy), `h` device pixels tall. */
  number(text: string, cx: number, cy: number, h: number): void {
    const cw = (h * DIGIT.w) / DIGIT.h;
    let x = cx - (cw * text.length) / 2;
    for (const ch of text) {
      const i = ch.charCodeAt(0) - 48;
      if (i >= 0 && i <= 9) {
        const u = DIGIT.x + i * DIGIT.w;
        this.push(x, cy - h / 2, x + cw, cy + h / 2, u, DIGIT.y, u + DIGIT.w, DIGIT.y + DIGIT.h, 1, 1, 1, 1);
      }
      x += cw * 0.8; // digits sit closer than their cells
    }
  }

  /** Draw what this frame collected. */
  render(): void {
    if (this.verts === 0) return;
    const gl = this.gl;
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
    const prevArrayBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null;
    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
    const prevCull = gl.isEnabled(gl.CULL_FACE);
    const pipeline = pipelineState(gl);
    const prevPipeline = pipeline.save();
    const prevActiveTex = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
    gl.activeTexture(gl.TEXTURE0);
    const prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    const prevAttribEnabled: boolean[] = [];
    for (let i = 0; i < this.maxAttribs; i++) prevAttribEnabled[i] = gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_ENABLED) as boolean;

    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (this.dirtyAtlas) {
      this.dirtyAtlas = false;
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.useProgram(this.program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    for (let i = 0; i < this.maxAttribs; i++) {
      if (i !== this.aPos && i !== this.aUv && i !== this.aColor) gl.disableVertexAttribArray(i);
    }
    gl.uniform2f(this.uSize, this.w, this.h);
    gl.uniform1i(this.uTex, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, this.verts * FLOATS_PER_VERT), gl.STREAM_DRAW);
    const stride = FLOATS_PER_VERT * 4;
    gl.enableVertexAttribArray(this.aPos);
    gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(this.aUv);
    gl.vertexAttribPointer(this.aUv, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(this.aColor);
    gl.vertexAttribPointer(this.aColor, 4, gl.FLOAT, false, stride, 16);
    gl.drawArrays(gl.TRIANGLES, 0, this.verts);

    gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    gl.activeTexture(prevActiveTex);
    gl.useProgram(prevProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, prevArrayBuf);
    if (prevBlend) gl.enable(gl.BLEND);
    else gl.disable(gl.BLEND);
    if (prevDepthTest) gl.enable(gl.DEPTH_TEST);
    else gl.disable(gl.DEPTH_TEST);
    if (prevCull) gl.enable(gl.CULL_FACE);
    else gl.disable(gl.CULL_FACE);
    pipeline.restore(prevPipeline);
    for (let i = 0; i < this.maxAttribs; i++) {
      if (prevAttribEnabled[i]) gl.enableVertexAttribArray(i);
      else gl.disableVertexAttribArray(i);
    }
  }
}
