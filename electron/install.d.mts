// Types for the two functions of electron/install.mjs the dev server borrows (tools/vite-plugin-dev-install.ts).

/** The file a map on the page's list stands for, or null when the key names no map of the install. */
export function mapOnDisk(root: string, path: unknown): string | null;
/** Delete a map, through `trash` where it works. Throws for anything that is not a map of the install. */
export function removeMap(root: string, path: unknown, trash: (file: string) => Promise<void>): Promise<void>;
