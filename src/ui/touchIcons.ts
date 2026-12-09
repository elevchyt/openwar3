// The touch layer's button faces (ui/hud.ts `buildTouchButtons`, docs/android.md): Town, Army,
// Right Click and Chat. WC3 has no such buttons, so their art is OURS — drawn for the project in
// the game's command-button manner (a 64×64 painting with its own bevel: lit top-left, shaded
// bottom-right, a black hairline), on one slate ground in steel and gold so the four read as a
// set. The developer picked each face from drawn options. SVG, so a face is sharp at whatever
// size a phone's stage makes the button; each is a data URL for `background-image`.

/** The bevel and the palette every face shares. Ids are per IMAGE (a data URL is a document of
 *  its own), so the four may reuse them. */
const DEFS = `
<linearGradient id="bl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff6d0" stop-opacity="0.55"/><stop offset="0.5" stop-color="#fff6d0" stop-opacity="0"/></linearGradient>
<linearGradient id="bd" x1="0" y1="0" x2="1" y2="1"><stop offset="0.5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.7"/></linearGradient>
<radialGradient id="bg" cx="0.4" cy="0.35" r="0.85"><stop offset="0" stop-color="#34425e"/><stop offset="0.6" stop-color="#151b2a"/><stop offset="1" stop-color="#05070b"/></radialGradient>
<linearGradient id="steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9dde4"/><stop offset="0.45" stop-color="#8a909c"/><stop offset="1" stop-color="#2c3038"/></linearGradient>
<linearGradient id="steelV" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e3e6ec"/><stop offset="0.5" stop-color="#8a909c"/><stop offset="1" stop-color="#3a3e47"/></linearGradient>
<radialGradient id="gold" cx="0.45" cy="0.4" r="0.8"><stop offset="0" stop-color="#fff7c2"/><stop offset="0.35" stop-color="#fcd312"/><stop offset="1" stop-color="#9a6a06"/></radialGradient>
<radialGradient id="glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#ffe35a" stop-opacity="0.85"/><stop offset="1" stop-color="#ffb000" stop-opacity="0"/></radialGradient>`;

const BEVEL = `
<rect x="1.5" y="1.5" width="61" height="61" fill="none" stroke="url(#bl)" stroke-width="3"/>
<rect x="1.5" y="1.5" width="61" height="61" fill="none" stroke="url(#bd)" stroke-width="3"/>
<rect x="0.5" y="0.5" width="63" height="63" fill="none" stroke="#000" stroke-width="1"/>`;

const face = (body: string, defs = ""): string =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>${DEFS}${defs}</defs><rect width="64" height="64" fill="url(#bg)"/>${body}${BEVEL}</svg>`,
  );

/** TOWN: a keep with a gold door and pennant between two towers. */
export const TOWN_ICON = face(`
<circle cx="32" cy="42" r="20" fill="url(#glow)" opacity="0.45"/>
<path d="M39 6 L39 16" stroke="#2a1a00" stroke-width="1.6"/>
<path d="M39.6 6.5 L52 9.5 L39.6 13 Z" fill="url(#gold)" stroke="#5a3d02" stroke-width="0.8"/>
<path d="M8 26 L8 20 L11 20 L11 23 L13 23 L13 20 L16 20 L16 23 L18 23 L18 20 L21 20 L21 26 L21 56 L8 56 Z" fill="url(#steel)" stroke="#0b0c10" stroke-width="1.4"/>
<path d="M43 26 L43 20 L46 20 L46 23 L48 23 L48 20 L51 20 L51 23 L53 23 L53 20 L56 20 L56 26 L56 56 L43 56 Z" fill="url(#steel)" stroke="#0b0c10" stroke-width="1.4"/>
<path d="M20 22 L20 15 L24 15 L24 18 L27 18 L27 15 L31 15 L31 18 L34 18 L34 15 L38 15 L38 18 L41 18 L41 15 L44 15 L44 22 L44 56 L20 56 Z" fill="url(#steelV)" stroke="#0b0c10" stroke-width="1.4"/>
<path d="M26 56 L26 44 C26 39 38 39 38 44 L38 56 Z" fill="url(#gold)" stroke="#3a2600" stroke-width="1.2"/>
<path d="M32 40.5 L32 56" stroke="#3a2600" stroke-width="1"/>
<rect x="29.5" y="25" width="5" height="8" rx="2.5" fill="#0b0c10"/>
<path d="M22.5 24 L22.5 52" stroke="#fff" stroke-opacity="0.35" stroke-width="1.6" stroke-linecap="round"/>
<rect x="4" y="56" width="56" height="5" fill="#1b2030"/>`);

/** ARMY: three helmets, the front one gold — a company of soldiers. */
export const ARMY_ICON = face(
  `
<circle cx="32" cy="38" r="20" fill="url(#glow)" opacity="0.4"/>
<use href="#helm" x="2" y="14" width="24" height="26" fill="url(#steel)"/>
<use href="#helm" x="38" y="14" width="24" height="26" fill="url(#steel)"/>
<use href="#helm" x="17" y="24" width="30" height="33" fill="url(#gold)"/>`,
  `<symbol id="helm" viewBox="0 0 24 26">
<path d="M2 14 C2 5 7 1 12 1 C17 1 22 5 22 14 L22 24 L15 24 L15 16 L9 16 L9 24 L2 24 Z" stroke="#0b0c10" stroke-width="1.2"/>
<path d="M12 1.5 L12 16" stroke="#0b0c10" stroke-width="1" opacity="0.6"/>
<rect x="4" y="11" width="16" height="2.6" fill="#0b0c10" opacity="0.85"/></symbol>`,
);

/** RIGHT CLICK: a mouse with its right button lit gold. */
export const RIGHT_CLICK_ICON = face(`
<circle cx="40" cy="20" r="17" fill="url(#glow)"/>
<path d="M32 9 C22 9 17 16 17 26 L17 41 C17 51 23 57 32 57 C41 57 47 51 47 41 L47 26 C47 16 42 9 32 9 Z" fill="url(#steel)" stroke="#0b0c10" stroke-width="1.6"/>
<path d="M32.6 10.2 C40.5 10.6 45.6 16.4 45.8 26 L45.8 29.4 L32.6 29.4 Z" fill="url(#gold)" stroke="#5a3d02" stroke-width="0.8"/>
<path d="M17 29.6 L47 29.6 M32 9.6 L32 29.6" stroke="#0b0c10" stroke-width="1.6" fill="none"/>
<path d="M21 33 C21 46 24 53 31 55" stroke="#fff" stroke-opacity="0.35" stroke-width="2" fill="none" stroke-linecap="round"/>
<path d="M50 8 L54 4 M53 14 L58 13 M45 5 L46 1" stroke="#ffe35a" stroke-width="2" stroke-linecap="round"/>`);

/** LEFT CLICK: the same mouse, mirrored — its left button lit gold. */
export const LEFT_CLICK_ICON = face(`
<circle cx="24" cy="20" r="17" fill="url(#glow)"/>
<path d="M32 9 C22 9 17 16 17 26 L17 41 C17 51 23 57 32 57 C41 57 47 51 47 41 L47 26 C47 16 42 9 32 9 Z" fill="url(#steel)" stroke="#0b0c10" stroke-width="1.6"/>
<path d="M31.4 10.2 C23.5 10.6 18.4 16.4 18.2 26 L18.2 29.4 L31.4 29.4 Z" fill="url(#gold)" stroke="#5a3d02" stroke-width="0.8"/>
<path d="M17 29.6 L47 29.6 M32 9.6 L32 29.6" stroke="#0b0c10" stroke-width="1.6" fill="none"/>
<path d="M21 33 C21 46 24 53 31 55" stroke="#fff" stroke-opacity="0.35" stroke-width="2" fill="none" stroke-linecap="round"/>
<path d="M14 8 L10 4 M11 14 L6 13 M19 5 L18 1" stroke="#ffe35a" stroke-width="2" stroke-linecap="round"/>`);

/** CHAT: a steel speech scroll with gold lines of writing. */
export const CHAT_ICON = face(`
<circle cx="32" cy="28" r="22" fill="url(#glow)" opacity="0.3"/>
<path d="M10 12 L54 12 C57 12 58 13.5 58 16.5 L58 38 C58 41 57 42.5 54 42.5 L30 42.5 L18 54 L20 42.5 L10 42.5 C7 42.5 6 41 6 38 L6 16.5 C6 13.5 7 12 10 12 Z" fill="url(#steelV)" stroke="#0b0c10" stroke-width="1.6" stroke-linejoin="round"/>
<path d="M14 21 L50 21 M14 27.5 L50 27.5 M14 34 L38 34" stroke="url(#gold)" stroke-width="3.2" stroke-linecap="round"/>
<path d="M14 21 L50 21 M14 27.5 L50 27.5 M14 34 L38 34" stroke="#5a3d02" stroke-width="3.2" stroke-linecap="round" stroke-opacity="0.25" transform="translate(0.6 0.8)"/>
<path d="M9 17 L9 37" stroke="#fff" stroke-opacity="0.4" stroke-width="1.6" stroke-linecap="round"/>`);
