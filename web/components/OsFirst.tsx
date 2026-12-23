"use client";

// The download buttons in the order of PLATFORMS (Linux, Windows, macOS, Android), with the
// visitor's own system moved to the front. The page is one cached render for everybody (ISR), so
// the server cannot know the system: OS_SCRIPT names it on <html> before the first paint and the
// CSS puts that button first (`.downloads__item` in globals.css), so nothing moves after load.
// Then, once mounted, the DOM is put in the same order, for Tab and for screen readers, which
// read the document and not the CSS.

import { useEffect, useState, type ReactNode } from "react";
import type { Platform } from "@/lib/github";

export function OsFirst({ items }: { items: ReadonlyArray<{ id: Platform; soon: boolean; node: ReactNode }> }) {
  const [os, setOs] = useState<string | undefined>();
  useEffect(() => setOs(document.documentElement.dataset.os), []);
  // A "Coming soon" keeps its place: the DMG and the APK join a release minutes after it is
  // published, and the row must not reshuffle for that long. It is never moved to the front.
  const rank = (i: (typeof items)[number]) => (i.id === os && !i.soon ? 0 : 1);
  const ordered = [...items].sort((a, b) => rank(a) - rank(b));
  return (
    <div className="downloads__row">
      {ordered.map((i) => (
        <span key={i.id} className="downloads__item" data-platform={i.id} data-soon={i.soon || undefined}>
          {i.node}
        </span>
      ))}
    </div>
  );
}
