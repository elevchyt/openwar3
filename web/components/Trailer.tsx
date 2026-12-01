"use client";

import { useState } from "react";
import { PlayIcon } from "./Icons";
import { MEDIA_VARIANTS } from "@/lib/mediaVariants";

/** The trailer's id on YouTube (the part after `watch?v=`). With none, the hero has no trailer. */
const YOUTUBE_ID = "RP9d3-urfrQ";
const POSTER = "/media/trailer.avif";
const LENGTH = "2:00";

// The trailer in the Esc-panel frame. It is our own still until it is pressed, and YouTube's player
// after: the embed is over a megabyte of script, and until somebody asks to watch, nothing at all is
// requested from YouTube (which is also what keeps its cookies off the page: youtube-nocookie).
export function Trailer() {
  const [playing, setPlaying] = useState(false);
  if (!YOUTUBE_ID) return null;
  const v = MEDIA_VARIANTS[POSTER];
  const srcSet = v && [...v.widths.map((w) => `${POSTER.replace(/\.avif$/, `@${w}.avif`)} ${w}w`), `${POSTER} ${v.width}w`].join(", ");
  return (
    <div className="ow3-panel trailer-frame">
      <div className="trailer">
        {playing ? (
          <iframe
            className="trailer__embed"
            src={`https://www.youtube-nocookie.com/embed/${YOUTUBE_ID}?autoplay=1&rel=0&playsinline=1`}
            title="OpenWar3 trailer"
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
            // YouTube refuses an embed whose page sends no referrer (its "error 153")
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <button type="button" className="trailer__poster" onClick={() => setPlaying(true)} data-hotkey="t">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={POSTER} srcSet={srcSet} sizes="(max-width: 1040px) 94vw, 990px" alt="" draggable={false} decoding="async" />
            <span className="trailer__play">
              <PlayIcon />
            </span>
            <span className="trailer__caption">
              Watch the trailer <small>{LENGTH}</small>
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
