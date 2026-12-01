"use client";

// The download buttons, with the visitor's own system first. The page is one cached render for
// everybody (ISR), so the server cannot know the system: OS_SCRIPT names it on <html> before the
// first paint and the CSS puts that button first (`.downloads__item` in globals.css), so nothing
// moves after load. Then, once mounted, the DOM is put in the same order, for Tab and for screen
// readers, which read the document and not the CSS.

import { useEffect, useState, type ReactNode } from "react";
import type { Platform } from "@/lib/github";

export function OsFirst({ items }: { items: ReadonlyArray<{ id: Platform; node: ReactNode }> }) {
  const [os, setOs] = useState<string | undefined>();
  useEffect(() => setOs(document.documentElement.dataset.os), []);
  const ordered = [...items].sort((a, b) => Number(b.id === os) - Number(a.id === os));
  return (
    <div className="downloads__row">
      {ordered.map((i) => (
        <span key={i.id} className="downloads__item" data-platform={i.id}>
          {i.node}
        </span>
      ))}
    </div>
  );
}
