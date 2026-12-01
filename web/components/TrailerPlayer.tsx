"use client";

// The trailer's own player, dressed as the game: a marble console strip, glue buttons, and the
// loading screen's bar (the kit's .ow3-progress) as the seek bar. Space/K plays, the arrows seek
// five seconds, Up/Down are the volume, M mutes and F goes full screen. FULL SCREEN is the whole
// player rather than the <video>, so the console comes along; an iPhone has only the video's own.
//
// NOT MOUNTED ANYWHERE: the trailer is a YouTube embed (Trailer.tsx), which brings YouTube's own
// player. This is kept, working, for the day a video is served by us. To use it, put
// `<TrailerPlayer src="….mp4" poster="/media/trailer.avif" />` where Trailer.tsx has its iframe (it
// fills the nearest positioned box), and give that box an `onKeyDown` that stops propagation, or
// the page's letter hotkeys start a download while somebody is watching.

import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import "./TrailerPlayer.css";
import { FullscreenExitIcon, FullscreenIcon, MutedIcon, PauseIcon, PlayIcon, ReplayIcon, SpeakerIcon } from "./Icons";

/** How long the console stays up after the last sign of life. */
const IDLE_MS = 2600;
const SEEK_STEP = 5;

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function TrailerPlayer({ src, poster, onEnded }: { src: string; poster: string; onEnded?: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const idleTimer = useRef(0);
  const dragging = useRef(false);
  const tapWoke = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [failed, setFailed] = useState(false);
  const [duration, setDuration] = useState(0);
  const [second, setSecond] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [full, setFull] = useState(false);
  const [idle, setIdle] = useState(false);
  const [peek, setPeek] = useState<number | null>(null);

  // Any sign of life brings the console back and starts its clock again.
  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), IDLE_MS);
  }, []);

  useEffect(() => {
    // The press that mounted this is the gesture that lets it play with sound.
    root.current?.focus({ preventScroll: true });
    video.current?.play().catch(() => setWaiting(false));
    wake();
    const onFull = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", onFull);
    return () => {
      document.removeEventListener("fullscreenchange", onFull);
      clearTimeout(idleTimer.current);
    };
  }, [wake]);

  // The bar is written straight to its style, every frame: `timeupdate` is four a second.
  const draw = useCallback(() => {
    const v = video.current;
    if (!v || !bar.current) return;
    const f = v.duration ? v.currentTime / v.duration : 0;
    bar.current.style.setProperty("--ow3-progress", f.toFixed(5));
    bar.current.toggleAttribute("data-empty", f < 0.002);
    setSecond(Math.floor(v.currentTime));
  }, []);
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const tick = () => {
      draw();
      id = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(id);
  }, [playing, draw]);

  const toggle = useCallback(() => {
    const v = video.current;
    if (!v) return;
    if (v.paused || v.ended) v.play().catch(() => {});
    else v.pause();
  }, []);
  const seekTo = useCallback(
    (t: number) => {
      const v = video.current;
      if (!v || !v.duration) return;
      v.currentTime = Math.min(v.duration, Math.max(0, t));
      draw();
    },
    [draw],
  );
  const applyVolume = useCallback((x: number) => {
    const v = video.current;
    if (!v) return;
    v.volume = clamp01(x);
    v.muted = v.volume === 0;
  }, []);
  const toggleMute = useCallback(() => {
    const v = video.current;
    if (!v) return;
    if (v.muted && v.volume === 0) v.volume = 0.5;
    v.muted = !v.muted;
  }, []);
  const toggleFull = useCallback(() => {
    const el = root.current;
    const v = video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (el?.requestFullscreen) el.requestFullscreen().catch(() => {});
    else v?.webkitEnterFullscreen?.();
  }, []);

  const fractionAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return clamp01((clientX - r.left) / r.width);
  };
  const onBarDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    dragging.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekTo(fractionAt(e.clientX) * duration);
  };
  const onBarMove = (e: PointerEvent<HTMLDivElement>) => {
    const f = fractionAt(e.clientX);
    if (e.pointerType === "mouse" || dragging.current) setPeek(f);
    if (dragging.current) seekTo(f * duration);
  };
  const onBarUp = () => {
    dragging.current = false;
    setPeek(null);
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    wake();
    const v = video.current;
    const tag = (e.target as HTMLElement).tagName;
    if (!v || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === " " && tag === "BUTTON") return; // the focused button's own press
    if (tag === "INPUT" && e.key.startsWith("Arrow")) return; // the volume slider's own
    switch (e.key.toLowerCase()) {
      case " ":
      case "k":
        toggle();
        break;
      case "arrowleft":
        seekTo(v.currentTime - SEEK_STEP);
        break;
      case "arrowright":
        seekTo(v.currentTime + SEEK_STEP);
        break;
      case "arrowup":
        applyVolume(v.volume + 0.1);
        break;
      case "arrowdown":
        applyVolume(v.volume - 0.1);
        break;
      case "home":
        seekTo(0);
        break;
      case "end":
        seekTo(v.duration);
        break;
      case "m":
        toggleMute();
        break;
      case "f":
        toggleFull();
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const loud = muted ? 0 : volume;
  const cls = ["player", playing && "is-playing", idle && playing && "is-idle"].filter(Boolean).join(" ");

  return (
    <div
      ref={root}
      className={cls}
      tabIndex={-1}
      role="group"
      aria-label="OpenWar3 trailer"
      onKeyDown={onKey}
      onFocus={wake}
      onPointerMove={wake}
      onPointerDown={(e) => {
        tapWoke.current = e.pointerType === "touch" && idle && playing;
        wake();
      }}
    >
      <video
        ref={video}
        className="player__video"
        src={src}
        poster={poster}
        playsInline
        preload="auto"
        // a tap that brought the console back is not also a pause
        onClick={() => !tapWoke.current && toggle()}
        onDoubleClick={toggleFull}
        onPlay={() => {
          setPlaying(true);
          setEnded(false);
          wake();
        }}
        onPause={() => setPlaying(false)}
        onPlaying={() => setWaiting(false)}
        onCanPlay={() => setWaiting(false)}
        onWaiting={() => setWaiting(true)}
        onError={() => setFailed(true)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onSeeked={draw}
        onProgress={(e) => {
          const b = e.currentTarget.buffered;
          if (b.length && e.currentTarget.duration) setBuffered(b.end(b.length - 1) / e.currentTarget.duration);
        }}
        onVolumeChange={(e) => {
          setVolume(e.currentTarget.volume);
          setMuted(e.currentTarget.muted);
        }}
        onEnded={(e) => {
          setEnded(true);
          setSecond(Math.round(e.currentTarget.duration));
          if (document.fullscreenElement) void document.exitFullscreen();
          onEnded?.();
        }}
      />

      {failed ? (
        <p className="player__note">The trailer could not be loaded.</p>
      ) : waiting ? (
        <p className="player__note">Loading…</p>
      ) : (
        !playing && (
          <button type="button" className="player__big" onClick={toggle} aria-label={ended ? "Play again" : "Play"}>
            <span className="trailer__play">{ended ? <ReplayIcon /> : <PlayIcon />}</span>
          </button>
        )
      )}

      <div className="player__console">
        <ConsoleButton label={playing ? "Pause" : ended ? "Play again" : "Play"} onClick={toggle}>
          {playing ? <PauseIcon /> : ended ? <ReplayIcon /> : <PlayIcon />}
        </ConsoleButton>
        <div
          className="player__seek"
          role="slider"
          tabIndex={0}
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={second}
          aria-valuetext={`${clock(second)} of ${clock(duration)}`}
          onPointerDown={onBarDown}
          onPointerMove={onBarMove}
          onPointerUp={onBarUp}
          onPointerCancel={onBarUp}
          onPointerLeave={() => !dragging.current && setPeek(null)}
        >
          <div className="ow3-progress" ref={bar} data-empty="">
            <div className="ow3-progress__track" ref={track}>
              <div className="player__buffered" style={{ width: `${buffered * 100}%` }} />
              <div className="ow3-progress__fill" />
              <div className="ow3-progress__glow" />
              <div className="ow3-progress__glass" />
              {peek !== null && <div className="player__peek" style={{ left: `${peek * 100}%` }} />}
            </div>
            {peek !== null && duration > 0 && (
              <span className="player__tip" style={{ "--at": peek } as CSSProperties}>
                {clock(peek * duration)}
              </span>
            )}
          </div>
        </div>
        <span className="player__time">
          {clock(second)}
          <span className="player__total"> / {clock(duration)}</span>
        </span>
        <ConsoleButton label={loud === 0 ? "Unmute" : "Mute"} onClick={toggleMute}>
          {loud === 0 ? <MutedIcon /> : <SpeakerIcon />}
        </ConsoleButton>
        <input
          className="player__volume"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={loud}
          aria-label="Volume"
          style={{ "--at": loud } as CSSProperties}
          onChange={(e) => applyVolume(Number(e.currentTarget.value))}
        />
        <ConsoleButton label={full ? "Leave full screen" : "Full screen"} onClick={toggleFull}>
          {full ? <FullscreenExitIcon /> : <FullscreenIcon />}
        </ConsoleButton>
      </div>
    </div>
  );
}

function ConsoleButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="player__btn" onClick={onClick} aria-label={label} title={label}>
      {children}
    </button>
  );
}
