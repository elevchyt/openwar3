import Image from "next/image";
import { GlueButton, Hotkeys, Panel } from "@openwar3/ui/react";
import { Downloads } from "@/components/Downloads";
import { FeatureCard, type Media } from "@/components/FeatureCard";
import { DiscordIcon, GitHubIcon, KofiIcon, StarIcon } from "@/components/Icons";
import { Trailer } from "@/components/Trailer";
import { REPO_URL, homeData } from "@/lib/github";

const DISCORD_URL = "https://discord.gg/G7aHbyR7gr";
const KOFI_URL = "https://ko-fi.com/lefterisdev";

// Re-rendered in the background at most every five minutes (lib/github.ts REVALIDATE — Next
// wants a literal here), so a new release shows up without a redeploy.
export const revalidate = 300;

const FEATURES: ReadonlyArray<{ title: string; body: string; media: Media }> = [
  {
    title: "A faithful recreation",
    body: "Every unit, ability, cost and timing is read straight out of your own Warcraft III: The Frozen Throne install. OpenWar3 is original code and ships zero Blizzard assets.",
    media: { kind: "image", src: "/media/game1.avif", alt: "A human base in OpenWar3, training from the Barracks" },
  },
  {
    title: "Computer+",
    body: "A second melee AI beside Blizzard's own, which runs from the scripts in your install. Computer+ never cheats at any difficulty, creeps, shops, and talks to its allies in team games.",
    media: { kind: "image", src: "/media/computerplus.avif", alt: "Three Computer+ (Normal) opponents seated in a game lobby", fit: "inset" },
  },
  {
    title: "Multiplayer with zero setup",
    body: "Host or join a game over the internet or your Local Area Network straight from the desktop app. No port forwarding, no accounts, no extra software.",
    media: { kind: "image", src: "/media/lan.avif", alt: "An eight-player Local Area Network lobby on Twilight Ruins counting down to start" },
  },
  {
    title: "Campaigns & custom maps",
    body: "Maps run their own JASS scripts on OpenWar3's interpreter, from the campaign chapters to custom games like Extreme Candy War.",
    media: { kind: "image", src: "/media/worldeditor.avif", alt: "The World Editor's map-and-quill icon", fit: "inset" },
  },
  {
    title: "Hotkeys your way",
    body: "Legacy, Grid, or your own CustomKeys.txt along with a hotkey indicator and the ability to customize hotkeys with a new editor.",
    media: { kind: "image", src: "/media/hotkeys.avif", alt: "A command card on the Grid hotkeys, lettered QWER, ASDF and ZXCV", fit: "inset" },
  },
  {
    title: "Keeps itself up to date",
    body: "The game checks for a new release at launch and offers it in its own message box. Say yes and it downloads, installs and restarts on its own.",
    media: { kind: "image", src: "/media/updater.avif", alt: "The OpenWar3 main menu downloading an update" },
  },
  {
    title: "Multiplayer reconnect",
    body: "A dropped connection no longer costs you the game. In a team game your seat is held for two minutes, and the main menu offers to put you straight back in.",
    media: { kind: "image", src: "/media/reconnect.avif", alt: "The main menu asking \"Reconnect?\" after a dropped team game on Lost Temple, with the time left to rejoin", fit: "inset" },
  },
  {
    title: "Push-to-talk voice chat",
    body: "Hold the / key and talk to your team in multiplayer, DotA-style. Each speaker's name lights up in their player colour.",
    media: { kind: "image", src: "/media/voicechat.avif", alt: "Two allies talking at once, each name lit on a plate in their player colour", fit: "inset" },
  },
  {
    title: "Huge control groups",
    body: "No 12-unit limit. Bind your whole army to a single group key and move it as one.",
    media: { kind: "image", src: "/media/controlgroups.avif", alt: "A 24-unit control group filling the selection panel", fit: "inset" },
  },
  {
    title: "Select army hotkey",
    body: "Press the - key to select every combat unit you own, workers left out. Double-tap to jump the camera to them.",
    media: { kind: "image", src: "/media/selectarmy.avif", alt: "A human army, its two heroes and Gryphon Riders all selected with one key", fit: "inset" },
  },
  {
    title: "Voice control mode",
    body: "An accessibility option so more people can play: hold the . key and speak your orders. Speech is recognised on your own machine.",
    media: { kind: "image", src: "/media/voicecontrol.avif", alt: "Units wearing spoken name tags beside the Voice commands hint box", fit: "inset" },
  },
  {
    title: "Proper text encoding",
    body: "Every alphabet displays out of the box, and side by side: Cyrillic, Chinese, Korean, Greek and more in the same chat, map or name. No more empty messages and names.",
    media: { kind: "image", src: "/media/textencoding.avif", alt: "All-chat lines in English, Russian and Korean side by side", fit: "inset" },
  },
];


export default async function Home() {
  const { release, stars } = await homeData();

  return (
    <>
      <Hotkeys />
      <header className="topbar">
        <div className="topbar__inner">
          <a className="topbar__brand" href="#top">
            OpenWar3
          </a>
          <nav className="topbar__nav">
            <a href="#features">Features</a>
            <a href="#contribute">Contribute</a>
          </nav>
          <div className="topbar__resources">
            <a className="resource resource--discord" href={DISCORD_URL} target="_blank" rel="noopener noreferrer" title="Join the OpenWar3 Discord">
              <span className="resource__icon">
                <DiscordIcon />
              </span>
              <span className="resource__label">Discord</span>
            </a>
            <a className="resource resource--kofi" href={KOFI_URL} target="_blank" rel="noopener noreferrer" title="Support OpenWar3 on Ko-fi">
              <span className="resource__icon">
                <KofiIcon />
              </span>
              <span className="resource__label">Support</span>
            </a>
            <a
              className="resource"
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              title="Star OpenWar3 on GitHub"
              aria-label={stars != null ? `Star OpenWar3 on GitHub (${stars} stars)` : "Star OpenWar3 on GitHub"}
            >
              <span className="resource__icon">
                <StarIcon />
              </span>
              <span className="resource__value">{stars ?? "Star"}</span>
              <span className="resource__github">
                <GitHubIcon />
              </span>
            </a>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="hero">
          <div className="hero__backdrop" aria-hidden>
            {/* drawn blurred at 30 % under a vignette, so two thirds of the viewport's width is plenty */}
            <Image src="/media/game2.avif" alt="" draggable={false} fill priority sizes="(max-width: 720px) 100vw, 66vw" />
          </div>
          <div className="hero__content">
            <h1 className="sr-only">OpenWar3</h1>
            <div className="hero__brand">
              <Image
                className="hero__logo"
                src="/openwar3-logo.avif"
                alt=""
                draggable={false}
                width={1683}
                height={935}
                priority
                sizes="(max-width: 720px) 78vw, 400px"
              />
              {/* a separate picture laid over the logo, so it comes off without touching the logo */}
              <Image className="hero__alpha" src="/alpha-tag.svg" alt="Alpha" draggable={false} width={240} height={78} priority />
            </div>
            <p className="hero__tagline">Warcraft III: The Frozen Throne, rebuilt in the open.</p>
            <p className="hero__lede">
              A modern, open-source reimplementation of the Warcraft III engine.
            </p>
            <Downloads release={release} />
            <Trailer />
          </div>
        </section>

        <section id="features" className="section">
          <h2 className="ow3-heading">Features</h2>
          <p className="section__lede">Everything below runs in the current release.</p>
          <div className="features">
            {FEATURES.map((f) => (
              <FeatureCard key={f.title} title={f.title} media={f.media}>
                {f.body}
              </FeatureCard>
            ))}
          </div>
        </section>


        <section id="contribute" className="section">
          <Panel className="cta">
            <h2 className="cta__title">Rally to the cause</h2>
            <p className="cta__lede">
              OpenWar3 is built in the open by people who still love this game. A <span className="ow3-gold">star on GitHub</span> is
              the single easiest way to help — it tells other players the project exists and keeps us going.
            </p>
            <div className="cta__buttons">
              <GlueButton
                size="lg"
                bordered
                href={REPO_URL}
                external
                hotkey="S"
                icon={<StarIcon />}
                label="Star on GitHub"
                sub={stars != null ? `${stars} ${stars === 1 ? "star" : "stars"} so far` : "Every star counts"}
              />
              <GlueButton
                size="lg"
                bordered
                href={`${REPO_URL}/blob/main/README.md#quick-start`}
                external
                hotkey="C"
                icon={<GitHubIcon />}
                label="Contribute"
                sub="Pull requests welcome"
              />
            </div>
            <div className="cta__ways">
              <div>
                <h3>Write code</h3>
                <p>
                  TypeScript, MIT-licensed. Clone it, run <span className="mono">pnpm dev</span>, pick a subsystem. The{" "}
                  <a href={`${REPO_URL}/tree/main/docs`} target="_blank" rel="noopener noreferrer">
                    docs
                  </a>{" "}
                  explain how each one matches the original.
                </p>
              </div>
              <div>
                <h3>Report what&apos;s different</h3>
                <p>
                  Something doesn&apos;t behave like Warcraft III?{" "}
                  <a href={`${REPO_URL}/issues`} target="_blank" rel="noopener noreferrer">
                    Open an issue
                  </a>{" "}
                  — a map and a screenshot go a long way.
                </p>
              </div>
              <div>
                <h3>Spread the word</h3>
                <p>Share it with the friends you used to play LAN with. Every new player finds bugs we haven&apos;t.</p>
              </div>
            </div>
          </Panel>
        </section>
      </main>

      <footer className="footer">
        <p>
          OpenWar3 is an independent open-source project, not affiliated with or endorsed by Blizzard Entertainment. Warcraft
          is a trademark of Blizzard Entertainment, Inc. You need a legitimate copy of Warcraft III: The Frozen Throne to play.
        </p>
        <p>
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
            GitHub
          </a>{" "}
          · MIT License · Set in Nowar Sans (SIL OFL 1.1)
        </p>
      </footer>
    </>
  );
}
