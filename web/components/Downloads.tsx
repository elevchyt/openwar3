import { GlueButton } from "@openwar3/ui/react";
import { OsFirst } from "./OsFirst";
import { AndroidIcon, AppleIcon, LinuxIcon, WindowsIcon } from "./Icons";
import { PLATFORMS, RELEASES_URL, VARIANTS, formatBytes, type LatestRelease, type Platform } from "@/lib/github";

const ICONS: Record<Platform, React.ReactNode> = {
  linux: <LinuxIcon />,
  windows: <WindowsIcon />,
  macos: <AppleIcon />,
  android: <AndroidIcon />,
};

// One button per target: the three desktop builds and the Android APK. Whether a platform is live is not written down anywhere on
// this page: it is whether the newest release carries that platform's artifact. The visitor's own
// system comes first (OsFirst) and the rest keep the order of PLATFORMS, macOS third and Android
// last. A "Coming soon" stays in its place and is never moved to the front, the visitor's own
// system included, since a button that downloads nothing is not a first choice.
export function Downloads({ release }: { release: LatestRelease | null }) {
  return (
    <div className="downloads">
      <OsFirst
        items={PLATFORMS.map((p) => ({
          id: p.id,
          soon: !isLive(p, release),
          node: <DownloadButton platform={p} release={release} />,
        }))}
      />
      <p className="downloads__meta">
        {release ? (
          <>
            Latest release{" "}
            <a href={release.url} target="_blank" rel="noopener noreferrer">
              {release.tag}
            </a>{" "}
            · {new Date(release.publishedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })} ·{" "}
          </>
        ) : null}
        <a href={RELEASES_URL} target="_blank" rel="noopener noreferrer">
          All releases
        </a>
      </p>
    </div>
  );
}

/** GitHub unreachable: keep every platform that ships live through the redirect route,
 *  which retries it (and lands on the releases page if it still cannot). */
function isLive(p: (typeof PLATFORMS)[number], release: LatestRelease | null): boolean {
  return !!release?.assets[p.id] || (!release && p.ships);
}

function DownloadButton({ platform: p, release }: { platform: (typeof PLATFORMS)[number]; release: LatestRelease | null }) {
  const asset = release?.assets[p.id];
  if (!isLive(p, release)) {
    return (
      <GlueButton
        size="lg"
        bordered
        disabled
        icon={ICONS[p.id]}
        label={p.label}
        sub="Coming soon"
        tooltip={{
          title: `${p.label} — Coming soon`,
          body: (
            <>
              A {p.label} build is on the way. <span className="ow3-gold">Star the repository</span> to hear when it lands.
            </>
          ),
        }}
      />
    );
  }
  // Every build of the platform, under the button's chevron: the button's own file first, then the
  // others the release carries — all of them while GitHub is unreachable (their redirects retry
  // it, as the button's does). A platform with no others gets no chevron.
  const others = VARIANTS.filter((v) => v.platform === p.id && (!release || release.variants[v.id])).map((v) => {
    const a = release?.variants[v.id];
    return { href: `/download/${v.id}`, label: v.label, sub: a ? `${v.format} · ${formatBytes(a.size)}` : v.format };
  });
  const menu = others.length
    ? [
        {
          href: `/download/${p.id}`,
          label: p.build ? `${p.label} ${p.build}` : p.label,
          sub: asset ? `${p.format} · ${formatBytes(asset.size)}` : p.format,
        },
        ...others,
      ]
    : [];
  return (
    <GlueButton
      size="lg"
      bordered
      href={`/download/${p.id}`}
      menu={menu}
      menuLabel={`All ${p.label} builds`}
      hotkey={p.label[0]}
      icon={ICONS[p.id]}
      label={p.label}
      sub={asset ? `${p.format} · ${formatBytes(asset.size)}` : p.format}
      tooltip={{
        title: `Download for ${p.label}`,
        body: asset ? (
          <>
            <span className="mono">{asset.name}</span>
            {p.id === "windows" ? (
              <>
                <br />
                32- and 64-bit; installs into your Warcraft III folder.
              </>
            ) : p.id === "linux" ? (
              <>
                <br />
                64-bit.
              </>
            ) : p.id === "android" ? (
              <>
                <br />
                Android 8 or later. Allow your browser to install apps when asked; it updates itself after that.
              </>
            ) : null}
          </>
        ) : (
          <>The newest release&apos;s {p.format}.</>
        ),
      }}
    />
  );
}
