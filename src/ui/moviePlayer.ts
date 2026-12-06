// The campaign MOVIES (docs/campaigns.md "Cinematics"): "The Awakening" before Terror of the
// Tides, the Human/Orc/Undead/Night Elf endings, the tutorial's two films.
//
// What 1.30.4 ships for one is three files, all named after the campaign row's third field
// (`OpenCinematic="Cinematic","The Awakening","IntroX"` → `IntroX`):
//
//   Movies\<name>.avi            VP9 video, no sound (video/avi.ts)
//   Movies\Audio\<name>.mp3      the whole soundtrack — score, voices, effects
//   Movies\Captions\<name>.srt   the words, for Options → Sound → "Subtitles"
//
// The browser decodes VP9 itself (WebCodecs `VideoDecoder`), so this is a small player: the
// demuxed frames are fed to the decoder a few ahead of the clock, each decoded frame is drawn
// on a canvas when the SOUNDTRACK's clock reaches its time (the mp3 is the master, as a film's
// sound is — a frame late is invisible, a voice late is not), and the captions go in the
// game's own `UI\FrameDef\Glue\MovieScreen.fdf` "Caption" frame, which is exactly that: a
// centred title-font line 0.1 up from the bottom of the screen.
//
// An MPQ-era install keeps its movies as `Movies\<name>.mpq` — RIFF AVIs too, but MPEG-4 Part 2
// under Blizzard's own `BLZ0` fourcc, which no browser decodes. `movieAvailable` answers false
// there and the row stays as it was: listed and dead.
//
// Escape, Space or a left click ends it — the developer's three skip keys. It comes and goes
// THROUGH BLACK, on the edition switch's fade (ui/glue.ts `WORLD_FADE_MS`, ours): the screen
// under it fades out before the first frame, and a skip — or the film's own end — fades picture
// and soundtrack down together before the black lifts off the screen it was started from.
// Nothing is shipped: every byte is the install's.

import { mountFdfScreen, type FdfScreen } from "./fdf/render";
import { WORLD_FADE_MS } from "./glue";
import { readAvi, parseSrt, vp9IsKey, VP9_CODEC, type AviVideo, type Caption } from "../video/avi";
import type { DataSource } from "../vfs/types";

const MOVIE_FDF = "UI\\FrameDef\\Glue\\MovieScreen.fdf";
const videoPath = (name: string): string => `Movies\\${name}.avi`;
const audioPath = (name: string): string => `Movies\\Audio\\${name}.mp3`;
const captionPath = (name: string): string => `Movies\\Captions\\${name}.srt`;

/** How many frames are kept decoded or decoding ahead of the clock. A second of film at 24 fps
 *  is ~1.5 MB of 800×368 frames, so this is cheap and rides out a slow frame of our own. */
const AHEAD = 24;

/** The WebCodecs codec string for an AVI fourcc this player can hand the browser, or null. */
function webCodec(fourcc: string): string | null {
  switch (fourcc.toUpperCase()) {
    case "VP90": return VP9_CODEC;
    case "VP80": return "vp8";
    default: return null;
  }
}

/** Can this install's movie `name` be played here? Asked of a whole campaign list as its screen
 *  opens, so it must not read the films (IntroX alone is tens of megabytes): the FILE is asked
 *  about by name — an MPQ-era install has `Movies\<name>.mpq` and no `.avi`, so it answers no
 *  there — and the BROWSER once, for the codec every 1.30+ movie is in. A file that turns out to
 *  be something else simply ends at once when played (`playMovie`). */
export async function movieAvailable(vfs: DataSource, name: string): Promise<boolean> {
  if (!name || !vfs.exists(videoPath(name))) return false;
  return vp9Supported();
}

let vp9Probe: Promise<boolean> | null = null;
function vp9Supported(): Promise<boolean> {
  if (typeof VideoDecoder === "undefined") return Promise.resolve(false);
  vp9Probe ??= VideoDecoder.isConfigSupported({ codec: VP9_CODEC, codedWidth: 800, codedHeight: 368, hardwareAcceleration: "prefer-software" })
    .then((r) => r.supported === true, () => false);
  return vp9Probe;
}

export interface MovieOptions {
  vfs: DataSource;
  /** The movie's name — the campaign row's file field (`IntroX`). */
  name: string;
  /** The soundtrack's volume, 0–1. */
  volume: number;
  /** Options → Sound → "Subtitles": show the captions. */
  subtitles: boolean;
  /** Where the player's full-screen layer goes. Default `document.body`. */
  container?: HTMLElement;
}

/** Play movie `name` to its end, or until Escape, Space or a left click. Resolves when it is off the screen;
 *  never rejects — a movie that cannot play simply ends. */
export async function playMovie(opts: MovieOptions): Promise<void> {
  const { vfs, name } = opts;
  const bytes = await vfs.read(videoPath(name));
  const avi = bytes ? readAvi(new Uint8Array(bytes)) : null;
  const codec = avi ? webCodec(avi.codec) : null;
  if (!bytes || !avi || !codec || typeof VideoDecoder === "undefined") return;
  const data = new Uint8Array(bytes);

  const layer = document.createElement("div");
  layer.className = "movie-player";
  layer.style.transitionDuration = `${WORLD_FADE_MS}ms`;
  const canvas = document.createElement("canvas");
  canvas.width = avi.width;
  canvas.height = avi.height;
  layer.appendChild(canvas);
  // The black the film goes out through, over the picture and the captions alike.
  const cover = document.createElement("div");
  cover.className = "movie-fade";
  cover.style.transitionDuration = `${WORLD_FADE_MS}ms`;
  layer.appendChild(cover);
  (opts.container ?? document.body).appendChild(layer);
  const ctx = canvas.getContext("2d");
  // The screen under it goes to black first: commit the transparent start, or it is a cut.
  void layer.offsetWidth;
  layer.classList.add("movie-on");
  const blackIn = sleep(WORLD_FADE_MS);

  // The captions, in the game's own frame. A missing FDF only costs the words.
  let captionScreen: FdfScreen | null = null;
  const captions: Caption[] = [];
  if (opts.subtitles) {
    const srt = await vfs.read(captionPath(name)).catch(() => null);
    if (srt) captions.push(...parseSrt(new TextDecoder().decode(srt)));
    if (captions.length) {
      captionScreen = await mountFdfScreen({ container: layer, vfs, fdfPath: MOVIE_FDF, rootFrame: "MovieScreen", overlayClass: "fdf-ingame movie-captions" }).catch(() => null);
    }
  }

  // The soundtrack is the clock. With none, the wall clock stands in for it.
  const mp3 = await vfs.read(audioPath(name)).catch(() => null);
  let audio: HTMLAudioElement | null = null;
  let audioUrl = "";
  if (mp3) {
    audioUrl = URL.createObjectURL(new Blob([mp3 as BlobPart], { type: "audio/mpeg" }));
    audio = new Audio(audioUrl);
    audio.volume = Math.max(0, Math.min(1, opts.volume));
  }
  const duration = avi.frames.length / avi.fps;
  let wallStart = -1;
  const now = (): number => {
    if (audio && !audio.paused && audio.currentTime > 0) return audio.currentTime;
    if (wallStart < 0) return 0;
    return (performance.now() - wallStart) / 1000;
  };

  return new Promise<void>((resolve) => {
    let done = false;
    let next = 0; // the next frame tick to hand the decoder
    let started = false; // the decoder has had its key frame
    const ready: VideoFrame[] = []; // decoded, in time order
    let raf = 0;

    let closing = false; // fading out: the film keeps running under the black until it is down

    /** Skipped, ended or failed: picture and soundtrack fade down together, everything is torn
     *  down on black, and the black lifts off the screen underneath. */
    const finish = (): void => {
      if (closing) return;
      closing = true;
      cover.classList.add("movie-fade-on");
      const loud = audio?.volume ?? 0;
      const from = performance.now();
      const quieten = (): void => {
        const p = Math.min(1, (performance.now() - from) / WORLD_FADE_MS);
        if (audio) audio.volume = loud * (1 - p);
        if (p < 1) requestAnimationFrame(quieten);
      };
      requestAnimationFrame(quieten);
      void sleep(WORLD_FADE_MS).then(async () => {
        done = true;
        cancelAnimationFrame(raf);
        for (const f of ready.splice(0)) f.close();
        try { decoder.close(); } catch { /* already closed by an error */ }
        if (audio) { audio.pause(); audio.src = ""; }
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        captionScreen?.dispose();
        canvas.remove();
        layer.classList.remove("movie-on");
        await sleep(WORLD_FADE_MS);
        window.removeEventListener("keydown", onKey, true);
        layer.remove();
        resolve();
      });
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" && e.code !== "Space") return;
      // Swallowed until the black has lifted, so the screen under the film never hears a skip
      // as its own Escape (Back) or Space.
      e.preventDefault();
      e.stopImmediatePropagation();
      finish();
    };
    const onClick = (e: MouseEvent): void => {
      if (e.button !== 0) return;
      e.preventDefault();
      finish();
    };
    window.addEventListener("keydown", onKey, true);
    layer.addEventListener("mousedown", onClick);

    const decoder = new VideoDecoder({
      output: (frame) => {
        if (done) frame.close();
        else ready.push(frame);
      },
      error: (err) => {
        console.warn(`[movie] ${name}: the decoder gave up —`, err);
        finish();
      },
    });
    // SOFTWARE decoding, asked for: Chrome's default path handed the film to the GPU's VP9 decoder
    // and that one gave up ~25 frames in ("EncodingError: Decoding error.") on a machine where
    // libvpx plays it end to end — and an 800×368 film at 24 fps is nothing for a CPU.
    decoder.configure({ codec, codedWidth: avi.width, codedHeight: avi.height, hardwareAcceleration: "prefer-software" });

    /** Hand the decoder frames until AHEAD of them are decoded or in flight. A dropped frame
     *  (an empty chunk) is a tick with no picture: the one before it stays up. */
    const feed = (video: AviVideo): void => {
      while (next < video.frames.length && ready.length + decoder.decodeQueueSize < AHEAD) {
        const { offset, size } = video.frames[next];
        const timestamp = Math.round((next / video.fps) * 1e6);
        next++;
        if (!size) continue;
        const chunk = data.subarray(offset, offset + size);
        const key = codec === VP9_CODEC ? vp9IsKey(chunk) : !started;
        if (!started && !key) continue; // a decoder must open on a key frame
        started = true;
        decoder.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp, data: chunk }));
      }
      if (next >= video.frames.length && decoder.state === "configured" && decoder.decodeQueueSize === 0 && !flushing) {
        flushing = true;
        void decoder.flush().catch(() => {});
      }
    };
    let flushing = false;

    let caption = -1;
    const tick = (): void => {
      if (done) return;
      feed(avi);
      const t = now();
      // The newest frame whose time has come goes up; anything older is dropped unseen.
      let show: VideoFrame | null = null;
      while (ready.length && ready[0].timestamp / 1e6 <= t) {
        show?.close();
        show = ready.shift()!;
      }
      if (show) {
        ctx?.drawImage(show, 0, 0, canvas.width, canvas.height);
        show.close();
      }
      if (captionScreen) {
        const at = captions.findIndex((c) => t >= c.start && t < c.end);
        if (at !== caption) {
          caption = at;
          captionScreen.setText("Caption", at >= 0 ? captions[at].text.replace(/\n/g, "|n") : "");
        }
      }
      const audioOver = !audio || audio.ended || audio.error !== null;
      if (t >= duration && audioOver && !ready.length) finish();
      raf = requestAnimationFrame(tick);
    };

    feed(avi);
    const begin = (): void => {
      wallStart = performance.now();
      raf = requestAnimationFrame(tick);
    };
    const start = (): void => {
      if (!audio) return begin();
      // A click opened the movie, so the page may make sound; if the browser still refuses,
      // the film plays silent on the wall clock rather than not at all.
      audio.play().then(begin, (err) => {
        console.warn(`[movie] ${name}: the soundtrack would not start —`, err);
        audio = null;
        begin();
      });
    };
    void blackIn.then(() => { if (!closing) start(); });
  });
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
