# OpenWar3 — landing page

The site at the project's public URL: a Next.js (App Router) app, deployed to Vercel by hand with
**Root Directory = `web`**. It has its own lockfile and shares one thing with the engine: the UI kit in `../packages/ui`.

```bash
pnpm install
pnpm dev          # http://localhost:3000
pnpm build        # typecheck + production build
```

## Downloads are never edited by hand

`lib/github.ts` reads the newest GitHub release at request time (cached 5 minutes):

- `/download/linux`, `/download/windows`, `/download/macos`, `/download/android` redirect to that
  release's `.AppImage` / `.exe` / `.dmg` / `-android.apk`. These links never name a version, so they never go stale.
- A platform whose artifact is missing from the latest release shows **Coming soon** — so the
  day a release carries a `.exe`, the Windows button goes live with no change here.
- The star count in the top bar and the call-to-action comes from the same API.
- The Windows button is ONE installer for 32- and 64-bit Windows (`OpenWar3-Setup-<version>.exe`,
  built with `pnpm release:win` at the repo root, see `../docs/windows.md`).
- The Android button is the sideloaded, self-updating APK (`OpenWar3-<version>-android.apk`, built
  and uploaded by the `Android release` workflow when a release is published, see
  `../docs/android.md`). An Android visitor sees
  it first.

**A failed GitHub call never replaces a good page.** The home page is ISR (`revalidate = 300`),
and a rate-limited revalidation used to render a page with no version and every button on
"Coming soon" — then serve it for five minutes. `homeData()` throws instead, which is Next's
contract for "keep the last generated page and retry on the next request". Only the BUILD falls
back to rendering without GitHub, so a deploy never fails on it. Adding an asset to an existing
release (as the Windows installer was added to v0.3.4) is picked up the same way: within five
minutes, plus the one request that is served the stale page while the new one renders.

The unauthenticated GitHub API allows 60 requests an hour per IP; the 5-minute cache stays well
under it. To lift the limit anyway, set a read-only `GITHUB_TOKEN` in the Vercel project.
`NEXT_PUBLIC_SITE_URL` sets the canonical URL used for social previews.

The visitor's own system is the first button (`components/OsFirst.tsx`): the page is one cached
render for everybody, so `lib/os.ts` names the system on `<html>` before the first paint. The rest
keep the order of `PLATFORMS` in `lib/github.ts` (Linux, Windows, macOS, Android), and a "Coming
soon" stays in its place but is never moved to the front.

## The trailer

`components/Trailer.tsx` is a YouTube embed behind our own still: `YOUTUBE_ID` is the video, and
`public/media/trailer.avif` the still (run `pnpm media` after replacing it). Nothing is requested
from YouTube until it is pressed. `components/TrailerPlayer.tsx` is a player of our own in the
game's dress (the loading bar as the seek bar); nothing mounts it today. Its header says how to.

## The look — and why there are no game textures in it

The page is dressed as the Frozen Throne glue screens: navy glue buttons with the blue-lit bevel,
the Human options-menu panel (stone frame, gold rule, blue marble), the gold-stroke tooltip slab,
gold captions with a white hotkey letter (the letters work — press **L**, **S** or **C**).

None of that lives here. It is the shared UI kit in [`../packages/ui`](../packages/ui) — the
same one the game's first screen is built from — imported as `@openwar3/ui` (the stylesheet in
`app/layout.tsx`, the React components from `@openwar3/ui/react`). This folder only lays the page
out. The kit is a `file:` dependency, hard-linked into `node_modules`: **after adding or renaming
a file in the kit, run `pnpm install` here.** Its README covers how the frames are drawn with zero
Blizzard assets, and the typeface (**OpenWar3 Sans**, an OFL subset of Nowar Sans) that
`app/layout.tsx` loads out of it.

## Adding feature footage

A new or replaced screenshot in `public/media/` wants `pnpm media` afterwards: it cuts the
480/960 px copies (`<name>@<w>.avif`) the cards pick from with `srcset`, so an old CPU never
decodes a 1600×900 AVIF for a 400 px card, and regenerates `lib/mediaVariants.ts`.

Put clips in `public/media/` and change the card's `media` in `app/page.tsx`:

```ts
media: { kind: "video", src: "/media/computer-plus.mp4", poster: "/media/computer-plus.jpg" }
```

Videos autoplay muted and loop. Keep them short (H.264 MP4, ≤ ~8 MB) — they are served as
static files, not through the image optimiser.
