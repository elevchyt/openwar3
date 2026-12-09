// Small single-colour glyphs; they take the caption's colour (currentColor).
//
// Every UI glyph is lucide's (lucide-react). Only the BRAND marks below are drawn here, because
// lucide draws none (its `Apple` is the fruit).

import { Maximize, Minimize, Pause, Play, RotateCcw, Star, Volume2, VolumeX } from "lucide-react";

// 1em square like the brand marks, so a lucide glyph drops into the same slots. Star and Play were
// solid glyphs, and stay solid.
const lucide = { size: "1em", "aria-hidden": true } as const;
export const StarIcon = () => <Star {...lucide} fill="currentColor" />;
export const PlayIcon = () => <Play {...lucide} fill="currentColor" />;
export const PauseIcon = () => <Pause {...lucide} fill="currentColor" />;
export const ReplayIcon = () => <RotateCcw {...lucide} />;
export const SpeakerIcon = () => <Volume2 {...lucide} />;
export const MutedIcon = () => <VolumeX {...lucide} />;
export const FullscreenIcon = () => <Maximize {...lucide} />;
export const FullscreenExitIcon = () => <Minimize {...lucide} />;

export function LinuxIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="currentColor">
      <path d="M12 2c-2.2 0-3.6 1.9-3.6 4.6 0 1.3.3 2.3-.4 3.6-.9 1.6-2.6 3.4-2.9 6-.1.9.2 1.6.7 2-.6.3-1.5.5-1.6 1.3-.1.9 1.3 1.2 2.6 1.6 1.2.4 2.3 1 3.1.9.8-.1 1.2-.7 1.3-1.2h1.6c.1.5.5 1.1 1.3 1.2.8.1 1.9-.5 3.1-.9 1.3-.4 2.7-.7 2.6-1.6-.1-.8-1-1-1.6-1.3.5-.4.8-1.1.7-2-.3-2.6-2-4.4-2.9-6-.7-1.3-.4-2.3-.4-3.6C15.6 3.9 14.2 2 12 2Zm-1.5 3.6c.5 0 .8.6.8 1.2 0 .3-.1.6-.2.8l-.5-.1c.1-.2.2-.4.2-.7 0-.4-.2-.7-.4-.7s-.4.3-.4.7c0 .2 0 .4.1.5l-.4.2c-.1-.2-.2-.5-.2-.8 0-.6.4-1.1 1-1.1Zm3 0c.6 0 1 .5 1 1.1 0 .3-.1.6-.2.8l-.4-.2c.1-.1.1-.3.1-.5 0-.4-.2-.7-.4-.7s-.4.3-.4.7c0 .3.1.5.2.7l-.5.1c-.1-.2-.2-.5-.2-.8 0-.6.3-1.2.8-1.2ZM12 8.4c.7 0 2 .6 2 .9 0 .4-1.4 1.2-2 1.2s-2-.8-2-1.2c0-.3 1.3-.9 2-.9Zm-2.6 3c.7.5 1.6 1 2.6 1s1.9-.5 2.6-1c.6 1.4 1.8 2.9 1.8 4.8 0 1.9-1.9 2.8-4.4 2.8s-4.4-.9-4.4-2.8c0-1.9 1.2-3.4 1.8-4.8Z" />
    </svg>
  );
}

export function WindowsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="currentColor">
      <path d="M3 5.5 10.4 4.5v7H3v-6Zm8.4-1.1L21 3v8.5h-9.6V4.4ZM3 12.5h7.4v7L3 18.5v-6Zm8.4 0H21V21l-9.6-1.4v-7.1Z" />
    </svg>
  );
}

export function AppleIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="currentColor">
      <path d="M16.4 12.6c0-2.5 2-3.6 2.1-3.7-1.2-1.7-3-1.9-3.6-2-1.5-.2-3 .9-3.8.9-.8 0-2-.9-3.3-.9-1.7 0-3.3 1-4.2 2.5-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.6 3.2 2.6 1.3-.1 1.8-.8 3.3-.8s2 .8 3.3.8c1.4 0 2.3-1.3 3.1-2.5 1-1.4 1.4-2.8 1.4-2.9-.1 0-2.8-1-2.8-4.2ZM14 5.2c.7-.8 1.2-2 1-3.2-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1.1 3.1 1.2.1 2.3-.6 3-1.4Z" />
    </svg>
  );
}

/** The Android robot's head: the dome with its two antennae and eyes. */
export function AndroidIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="currentColor">
      <path d="M7.2 4.1a.5.5 0 0 1 .7.2l1.3 2.2A8.7 8.7 0 0 1 12 6c1 0 1.9.2 2.8.5l1.3-2.2a.5.5 0 1 1 .9.5l-1.3 2.2c2.6 1.4 4.4 4 4.6 7H3.7c.2-3 2-5.6 4.6-7L7 4.8a.5.5 0 0 1 .2-.7ZM8.3 10.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm7.4 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z" />
    </svg>
  );
}

export function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="currentColor">
      <path d="M12 2C6.5 2 2 6.6 2 12.2c0 4.5 2.9 8.3 6.8 9.7.5.1.7-.2.7-.5v-1.9c-2.8.6-3.4-1.2-3.4-1.2-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.6 2.4 1.1 2.9.9.1-.7.4-1.1.6-1.4-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.5 9.5 0 0 1 5 0c1.9-1.3 2.7-1 2.7-1 .6 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9v2.8c0 .3.2.6.7.5A10.1 10.1 0 0 0 22 12.2C22 6.6 17.5 2 12 2Z" />
    </svg>
  );
}

/** A coffee cup with a heart on it — Ko-fi's mark, drawn in two colours: the cup takes the
 *  caption's colour and the heart is Ko-fi red. */
export function KofiIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden>
      <path
        fill="currentColor"
        d="M3 6.5h14.2c2.9 0 4.8 1.9 4.8 4.4 0 2.6-2 4.5-4.7 4.5h-.8c-.7 2.3-2.8 3.9-5.3 3.9H8.1c-2.8 0-5.1-2.3-5.1-5.1V6.5Zm14 2.3v4.4h.4c1.4 0 2.4-.9 2.4-2.2 0-1.3-1-2.2-2.4-2.2H17Z"
      />
      <path fill="#ff5e5b" d="M10 10.2c-.6-.8-2.2-.6-2.2.8 0 1.3 1.6 2.4 2.2 2.9.6-.5 2.2-1.6 2.2-2.9 0-1.4-1.6-1.6-2.2-.8Z" />
    </svg>
  );
}

export function DiscordIcon() {
  return (
    <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden fill="currentColor">
      <path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
    </svg>
  );
}
